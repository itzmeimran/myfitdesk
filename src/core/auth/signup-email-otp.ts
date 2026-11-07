import "server-only";
import { createHmac, randomInt } from "node:crypto";
import { createServiceClient } from "@/core/db/service-client";
import { createClient } from "@/core/db/server-client";
import { serverEnv } from "@/core/config/server";
import { sendSystemEmail } from "@/features/email/system-email";
import { signupOtpEmail } from "@/features/email/templates";

/**
 * Signup email verification by 6-digit code (migration 0165).
 *
 * - A code is valid for 15 minutes and works once.
 * - A new code can be requested 5 minutes after the last one; it replaces
 *   the old code, so only the newest one is ever accepted. The cooldown is
 *   enforced in Postgres (issue_signup_email_otp), not only in the UI.
 * - 5 wrong guesses lock the code; the person then requests a new one.
 * - Only an HMAC of the code is stored.
 */
export const SIGNUP_OTP_TTL_SECONDS = 15 * 60;
export const SIGNUP_OTP_RESEND_SECONDS = 5 * 60;

export type SignupOtpTiming = { resendAvailableAt: string; expiresAt: string };

function otpHash(email: string, code: string): string {
  const pepper = serverEnv.AUTH_OTP_PEPPER ?? serverEnv.SUPABASE_SECRET_KEY;
  return createHmac("sha256", pepper).update(`signup-email:${email.toLowerCase()}:${code}`).digest("hex");
}

function timing(sentAt: string, expiresAt: string): SignupOtpTiming {
  return {
    resendAvailableAt: new Date(new Date(sentAt).getTime() + SIGNUP_OTP_RESEND_SECONDS * 1000).toISOString(),
    expiresAt,
  };
}

export type IssueSignupOtpResult =
  | { status: "sent"; timing: SignupOtpTiming }
  | { status: "cooldown"; timing: SignupOtpTiming }
  | { status: "failed"; error: string };

/** Create (or replace) the code and email it. On a delivery failure the
 * code is withdrawn, so the person can ask again straight away. */
export async function issueSignupOtp(userId: string, email: string): Promise<IssueSignupOtpResult> {
  const service = createServiceClient();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const { data, error } = await service.rpc("issue_signup_email_otp", {
    p_user_id: userId,
    p_email: email,
    p_otp_hash: otpHash(email, code),
    p_ttl_seconds: SIGNUP_OTP_TTL_SECONDS,
    p_cooldown_seconds: SIGNUP_OTP_RESEND_SECONDS,
  });
  const row = Array.isArray(data) ? data[0] : null;
  if (error || !row) {
    console.error("[signup] couldn't issue email code", { code: error?.code ?? "no_row" });
    return { status: "failed", error: "Couldn't create a verification code. Try again in a moment." };
  }
  if (!row.issued) return { status: "cooldown", timing: timing(row.sent_at, row.expires_at) };

  const rendered = signupOtpEmail({ code, expiresInMinutes: SIGNUP_OTP_TTL_SECONDS / 60 });
  const sent = await sendSystemEmail({ to: email, ...rendered });
  if (!sent.ok) {
    await service.from("signup_email_otps").delete().eq("user_id", userId);
    return { status: "failed", error: `The verification code couldn't be sent: ${sent.error}` };
  }
  return { status: "sent", timing: timing(row.sent_at, row.expires_at) };
}

export type VerifySignupOtpResult = { ok: true } | { ok: false; error: string };

const VERIFY_ERRORS: Record<string, string> = {
  invalid: "That code isn't right. Check the email and try again.",
  expired: "That code has expired. Request a new one.",
  locked: "Too many wrong attempts. Request a new code.",
  missing: "That code is invalid or has expired. Request a new one.",
};

/** Check the code, confirm the email and sign the person in on `authClient`
 * (the cookie client for web, a mobile client for Android). */
export async function verifySignupOtp(
  email: string,
  code: string,
  authClient?: Awaited<ReturnType<typeof createClient>>,
): Promise<VerifySignupOtpResult> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("verify_signup_email_otp", {
    p_email: email,
    p_otp_hash: otpHash(email, code),
  });
  const row = Array.isArray(data) ? data[0] : null;
  if (error || !row) {
    console.error("[signup] couldn't verify email code", { code: error?.code ?? "no_row" });
    return { ok: false, error: "Couldn't verify the code right now. Try again." };
  }
  if (row.status !== "ok" || !row.user_id) {
    return { ok: false, error: VERIFY_ERRORS[row.status] ?? VERIFY_ERRORS.missing };
  }

  const { error: confirmError } = await service.auth.admin.updateUserById(row.user_id, { email_confirm: true });
  if (confirmError) return { ok: false, error: "Couldn't confirm your email. Try again." };

  // Same session hand-off as WhatsApp login: redeem an admin-generated
  // magic-link token through the normal client, which writes the session.
  const { data: link, error: linkError } = await service.auth.admin.generateLink({ type: "magiclink", email });
  if (linkError || !link.properties.hashed_token) {
    return { ok: false, error: "Your email is verified. Sign in to continue." };
  }
  const supabase = authClient ?? (await createClient());
  const { error: sessionError } = await supabase.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: "magiclink",
  });
  if (sessionError) return { ok: false, error: "Your email is verified. Sign in to continue." };
  return { ok: true };
}

/** The account behind an email, or null. */
export async function findSignupUser(email: string): Promise<{ userId: string; confirmed: boolean } | null> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("signup_user_by_email", { p_email: email });
  if (error) throw new Error("Couldn't look up the account.");
  const row = Array.isArray(data) ? data[0] : null;
  return row ? { userId: row.user_id, confirmed: row.email_confirmed } : null;
}
