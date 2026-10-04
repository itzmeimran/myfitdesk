import "server-only";
import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/core/db/service-client";
import { createClient } from "@/core/db/server-client";
import { serverEnv } from "@/core/config/server";
import { checkRateLimit } from "@/core/rate-limit";
import { sendLoginOtp } from "@/features/whatsapp/system-messaging";
import { ensureOwnerPhoneIdentity } from "./owner-phone-invitation";

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;

export const OTP_REQUEST_ACCEPTED =
  "If that mobile number has MyFitDesk access, a verification code has been sent.";
export const OTP_INVALID = "That code is invalid or has expired. Request a new code and try again.";

function rateKey(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function otpHash(phone: string, otp: string): string {
  // A dedicated pepper is recommended, but deployments that already have
  // the required Supabase service secret must not silently lose OTP login
  // just because the optional override has not been added yet.
  const pepper = serverEnv.AUTH_OTP_PEPPER ?? serverEnv.SUPABASE_SECRET_KEY;
  return createHmac("sha256", pepper).update(`${phone}:${otp}`).digest("hex");
}

function safeHashMatch(expected: string, actual: string): boolean {
  const left = Buffer.from(expected, "hex");
  const right = Buffer.from(actual, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function issueWhatsAppOtp(
  phone: string,
  clientAddress: string,
  options: { reportDeliveryFailure?: boolean } = {},
): Promise<"accepted" | "rate_limited" | "unavailable"> {
  const phoneKey = rateKey(phone);
  const ipKey = rateKey(clientAddress || "unknown");
  const limits = await Promise.all([
    checkRateLimit(`auth:wa:cooldown:${phoneKey}`, 1, OTP_RESEND_MS),
    checkRateLimit(`auth:wa:phone:${phoneKey}`, 5, 15 * 60 * 1000),
    checkRateLimit(`auth:wa:ip:${ipKey}`, 20, 15 * 60 * 1000),
  ]);
  if (limits.some((allowed) => !allowed)) return "rate_limited";

  const service = createServiceClient();
  const { data: memberships, error: membershipError } = await service
    .from("staff_memberships")
    .select("user_id")
    .eq("phone_e164", phone)
    .in("access_status", ["invite_pending", "active"])
    .is("deletion_requested_at", null);

  if (membershipError) {
    // Most importantly, this makes an unapplied 0089 migration visible to
    // the UI instead of pretending a code was sent. Do not log the phone.
    console.error("[auth] WhatsApp OTP access lookup failed", { code: membershipError.code || "unknown" });
    return "unavailable";
  }

  const userIds = [...new Set((memberships ?? []).map((row) => row.user_id))];
  if (userIds.length === 0) {
    const { data: invitation, error: invitationError } = await service.from("staff_invitations")
      .select("id, email, invited_first_name, invited_last_name")
      .eq("invitation_channel", "whatsapp").eq("role", "owner").eq("invited_phone", phone)
      .eq("status", "pending").gt("expires_at", new Date().toISOString()).maybeSingle();
    if (invitationError) return "unavailable";
    if (invitation) {
      const userId = await ensureOwnerPhoneIdentity(invitation.id, {
        email: invitation.email, first_name: invitation.invited_first_name, last_name: invitation.invited_last_name,
      });
      if (!userId) return "unavailable";
      userIds.push(userId);
    }
  }
  if (userIds.length !== 1) return options.reportDeliveryFailure ? "unavailable" : "accepted";

  const otp = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const { data: codeId, error } = await service.rpc("issue_auth_otp", {
    p_user_id: userIds[0],
    p_phone_number: phone,
    p_otp_hash: otpHash(phone, otp),
    p_expires_at: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    p_max_attempts: OTP_MAX_ATTEMPTS,
  });
  if (error) throw new Error("Couldn't issue a verification code.");

  try {
    await sendLoginOtp({ to: phone, code: otp });
  } catch (cause) {
    // Enumeration-safe response. Consume the unsent code so it can never be
    // accepted if delivery failed after the database write.
    // Never include the phone or OTP in this log.
    console.error("[auth] WhatsApp OTP delivery failed", {
      errorType: cause instanceof Error ? cause.name : "UnknownError",
    });
    await service
      .from("auth_otp_codes")
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", codeId!)
      .is("consumed_at", null);
    if (options.reportDeliveryFailure) return "unavailable";
  }
  return "accepted";
}

export async function verifyWhatsAppOtp(
  phone: string,
  otp: string,
  authClient?: Awaited<ReturnType<typeof createClient>>,
): Promise<boolean> {
  const service = createServiceClient();
  const { data: row } = await service
    .from("auth_otp_codes")
    .select("id, user_id, otp_hash, expires_at, attempt_count, max_attempts, consumed_at")
    .eq("phone_number", phone)
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!row || row.consumed_at || new Date(row.expires_at).getTime() <= Date.now() || row.attempt_count >= row.max_attempts) {
    return false;
  }

  if (!safeHashMatch(row.otp_hash, otpHash(phone, otp))) {
    await service.rpc("record_auth_otp_failure", { p_id: row.id });
    return false;
  }

  const consumedAt = new Date().toISOString();
  const { data: consumed } = await service
    .from("auth_otp_codes")
    .update({ consumed_at: consumedAt })
    .eq("id", row.id)
    .is("consumed_at", null)
    .lt("attempt_count", row.max_attempts)
    .gt("expires_at", consumedAt)
    .select("id")
    .maybeSingle();
  if (!consumed) return false;

  const { data: authUser, error: userError } = await service.auth.admin.getUserById(row.user_id);
  const email = authUser.user?.email;
  if (userError || !email) return false;

  // Redeem an admin-generated magic-link token locally through the normal
  // SSR client. verifyOtp writes the same Supabase session cookies used by
  // email/password sign-in; authorization continues through existing RLS.
  const { data: link, error: linkError } = await service.auth.admin.generateLink({ type: "magiclink", email });
  if (linkError || !link.properties.hashed_token) return false;

  // Recheck expiry, revoke and disabled access atomically before establishing
  // a session. A valid code alone must never enroll a revoked invitation.
  const { data: activated, error: activationError } = await service.rpc("complete_phone_login", {
    p_user_id: row.user_id, p_phone: phone,
  });
  if (activationError || !activated) return false;

  const supabase = authClient ?? await createClient();
  const { error: sessionError } = await supabase.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: "magiclink",
  });
  if (sessionError) return false;

  return true;
}
