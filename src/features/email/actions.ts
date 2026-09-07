"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { sendEmail } from "@/features/email/email.service";
import { testEmail, gymContactInfoFromOrg } from "@/features/email/templates";
import { checkRateLimit } from "@/core/rate-limit";

export type SendTestEmailResult = { error: string | null };

/**
 * The "verify MyFitDesk -> Nodemailer -> Resend SMTP -> inbox" check
 * (Feature 12). A server action, not a public Route Handler — it requires
 * a signed-in owner and always sends to that owner's own account email,
 * never an address supplied in the request, so there's no way to turn
 * this into an open mail-relay endpoint.
 */
export async function sendTestEmail(): Promise<SendTestEmailResult> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can send a test email." };
  }
  if (!ctx.email) {
    return { error: "Your account has no email on file." };
  }
  if (!(await checkRateLimit(`email:test:${ctx.organization.id}`, 5, 10 * 60 * 1000))) {
    return { error: "Too many test emails sent. Wait a few minutes and try again." };
  }

  const { subject, html, text } = testEmail({
    gymName: ctx.organization.name,
    gymInfo: gymContactInfoFromOrg(ctx.organization),
  });
  const result = await sendEmail({
    to: ctx.email,
    subject,
    html,
    text,
    organizationId: ctx.organization.id,
    emailType: "test",
  });

  return { error: result.ok ? null : result.error };
}
