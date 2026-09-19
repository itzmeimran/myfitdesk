"use server";

import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { resolveOrigin } from "@/core/http/resolve-origin";
import { checkRateLimit } from "@/core/rate-limit";
import { isEmailConfigured } from "@/features/email/transporter";
import { sendSystemEmail } from "@/features/email/system-email";
import { passwordResetEmail } from "@/features/email/templates";
import { emailField } from "@/core/validation/limits";

// Lives outside src/features/** for the same reason src/app/signup/actions.ts
// and dashboard/staff/actions.ts do: sending our own branded reset email
// needs supabase.auth.admin.generateLink(), which needs the service-role
// key, which features/** is lint-blocked from importing.
//
// Same generateLink({type:"recovery"}) + sendSystemEmail() + /auth/confirm
// pattern as signup's own confirmation email and staff invites — see those
// files' comments for the full reasoning. Falls back to Supabase's own
// supabase.auth.resetPasswordForEmail() (unbranded, but functional) when
// Resend isn't configured on this deployment.

const requestResetSchema = z.object({
  email: emailField().toLowerCase(),
});

export type RequestPasswordResetState = { error: string | null; sent: boolean };

/**
 * Deliberately never reveals whether the email belongs to an account —
 * every successful submission (valid email, not rate-limited) returns the
 * same "sent" response regardless of what generateLink()/
 * resetPasswordForEmail() actually did underneath. Anything else lets this
 * become an account-enumeration oracle for anyone who can reach a public,
 * signed-out page.
 */
export async function requestPasswordReset(
  _prev: RequestPasswordResetState,
  formData: FormData,
): Promise<RequestPasswordResetState> {
  const mobile = formData.get("client") === "android";
  const parsed = requestResetSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter a valid email.", sent: false };
  }

  if (!(await checkRateLimit(`forgot-password:${parsed.data.email}`, 3, 15 * 60 * 1000))) {
    return { error: "Too many requests. Wait a few minutes and try again.", sent: false };
  }

  if (!isEmailConfigured()) {
    const origin = await resolveOrigin();
    const supabase = await createClient();
    await supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: mobile ? "myfitdesk://auth/confirm?next=reset-password" : `${origin}/auth/callback?next=/reset-password`,
    });
    return { error: null, sent: true };
  }

  const serviceClient = createServiceClient();
  const origin = await resolveOrigin();
  const redirectTo = `${origin}/reset-password`;
  const { data, error } = await serviceClient.auth.admin.generateLink({
    type: "recovery",
    email: parsed.data.email,
    options: { redirectTo },
  });

  // No account for this email — generateLink errors, but the caller can't
  // learn that: fall through to the same "sent" response as a real send.
  if (!error) {
    const confirmationUrl = mobile
      ? `myfitdesk://auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=recovery&next=reset-password`
      : `${origin}/auth/confirm?token_hash=${encodeURIComponent(
          data.properties.hashed_token,
        )}&type=recovery&next=${encodeURIComponent("/reset-password")}`;

    const { subject, html, text } = passwordResetEmail({ confirmationUrl });
    await sendSystemEmail({ to: parsed.data.email, subject, html, text });
  }

  return { error: null, sent: true };
}
