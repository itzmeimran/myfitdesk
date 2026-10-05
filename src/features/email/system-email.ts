import "server-only";
import { serverEnv } from "@/core/config/server";
import { getTransporter } from "@/features/email/transporter";
import { describeEmailError } from "@/features/email/errors";

export type SendSystemEmailResult = { ok: true } | { ok: false; error: string };

/**
 * Sends a branded email that exists outside any tenant — used only for the
 * signup-confirmation email, which has to go out before an organization
 * exists at all. `sendEmail()` (email.service.ts) is for every other email
 * this app sends and always logs to `email_log`, whose `organization_id`
 * is `not null` and RLS-gated to an org the caller already belongs to —
 * neither holds for someone who's mid-signup, so this deliberately skips
 * that table entirely instead of trying to force a tenant-scoped log row
 * for an email that isn't tenant-scoped.
 */
export async function sendSystemEmail(input: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  /** Files to attach — e.g. the invoice PDF on a billing receipt. */
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}): Promise<SendSystemEmailResult> {
  try {
    const transporter = getTransporter();
    const fromName = serverEnv.EMAIL_FROM_NAME ?? "MyFitDesk";
    const fromAddress = serverEnv.EMAIL_FROM ?? "no-reply@myfitdesk.app";
    await transporter.sendMail({
      from: `${fromName} <${fromAddress}>`,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: describeEmailError(err) };
  }
}
