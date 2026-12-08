import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createServiceClient } from "@/core/db/service-client";
import { publicEnv } from "@/core/config/public";
import type { Database } from "@/core/db/database.types";
import { ensureOwnerPhoneIdentity } from "@/core/auth/owner-phone-invitation";
import { issueWhatsAppOtp } from "@/core/auth/whatsapp-otp";
import { withApiMonitoring } from "@/core/perf/api-monitor";

const schema = z.object({ invitationId: z.string().uuid() });
const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});

/** Admin JWT is verified in this tenant deployment's Supabase project.
 * The permission-gated RPC scopes the target before any Auth or send writes. */
async function handlePOST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: "Sign in to the admin panel before sending a code." }, 401);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Choose a valid owner invitation." }, 400);
  const actor = createClient<Database>(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: { user }, error: authError } = await actor.auth.getUser(token);
  if (authError || !user) return reply({ error: "Your admin session has expired. Sign in again." }, 401);
  const { data, error } = await actor.rpc("admin_get_owner_phone_delivery", { p_invitation_id: parsed.data.invitationId });
  if (error || !data) return reply({ error: "This invitation is unavailable or you don't have permission to send it." }, 403);
  const invitation = data as { email: string; phone: string; first_name: string | null; last_name: string | null };
  const service = createServiceClient();
  const invitationId = parsed.data.invitationId;
  const { data: target } = await service.from("staff_invitations")
    .select("organization_id").eq("id", invitationId).single();
  if (!target) return reply({ error: "Couldn't locate the gym for this invitation." }, 503);

  // Immediate authentication send. No payload, OTP or worker lock is stored.
  const { data: attempt, error: logError } = await service.from("whatsapp_messages").insert({
    organization_id: target.organization_id, phone_number_e164: invitation.phone,
    direction: "outbound", message_type: "template", template_name: "login_otp",
    category: "authentication", recipient_role: "owner", sender_mode: "managed",
    status: "processing", locked_at: null, credits_used: 0, attempts: 1,
  }).select("id").single();
  if (logError || !attempt) return reply({ error: "Couldn't record the OTP attempt. Try again shortly." }, 503);

  async function failure(message: string, status: number) {
    const { error } = await service.from("whatsapp_messages")
      .update({ status: "failed", error_message: message, failed_at: new Date().toISOString() })
      .eq("id", attempt!.id).eq("status", "processing");
    if (error) console.error("[auth] Owner OTP failure log failed", { code: error.code });
    return reply({ error: message }, status);
  }

  try {
    const userId = await ensureOwnerPhoneIdentity(invitationId, invitation);
    if (!userId) return failure("Couldn't prepare the owner's phone login. Try Resend OTP.", 503);
    const outcome = await issueWhatsAppOtp(invitation.phone, `admin:${user.id}`, {
      reportDeliveryFailure: true, ownerAttempt: { id: attempt.id, userId },
    });
    if (outcome === "rate_limited") return failure("Please wait before requesting another code.", 429);
    if (outcome === "unavailable") return failure("WhatsApp couldn't send the code. Try Resend OTP shortly.", 503);
    return reply({ ok: true });
  } catch {
    return failure("Couldn't send the WhatsApp code right now. Try Resend OTP shortly.", 503);
  }
}

export const POST = withApiMonitoring(handlePOST);
