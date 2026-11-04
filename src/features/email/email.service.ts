import "server-only";
import { createClient } from "@/core/db/server-client";
import { serverEnv } from "@/core/config/server";
import { checkRateLimit } from "@/core/rate-limit";
import { getTransporter } from "@/features/email/transporter";
import { describeEmailError } from "@/features/email/errors";
import type { EmailType } from "@/features/email/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  /** Always the caller's own ctx.organization.id from getSessionContext() —
   * never accept this from a client-supplied field. Required (not just
   * optional metadata) because every email this app sends is tenant data,
   * and logging it is how Feature 8/10's tenant-isolation record exists. */
  organizationId: string;
  memberId?: string | null;
  emailType: EmailType;
  /** Optional files or CID images. Payment receipts use this to embed the
   * exact shared receipt renderer instead of maintaining email-only markup. */
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
    cid?: string;
    contentDisposition?: "attachment" | "inline";
  }>;
};

export type SendEmailResult = { ok: true; messageId: string } | { ok: false; error: string };

/**
 * The one place the rest of the app calls to send an email. Callers never
 * touch Nodemailer, SMTP, or Resend directly — they build a subject/html
 * (see templates.ts) and hand it here. `from` is deliberately not a
 * parameter: it's always the fixed, verified myfitdesk.app sender below,
 * never anything a caller (let alone a frontend request) can override.
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  if (!EMAIL_RE.test(input.to)) {
    return { ok: false, error: "That doesn't look like a valid email address." };
  }
  if (!(await checkRateLimit(`email:${input.organizationId}`, 60, 60 * 1000))) {
    return { ok: false, error: "Too many emails sent in the last minute. Try again shortly." };
  }

  const fromName = serverEnv.EMAIL_FROM_NAME ?? "MyFitDesk";
  const fromAddress = serverEnv.EMAIL_FROM ?? "no-reply@myfitdesk.app";
  const supabase = await createClient();

  try {
    const transporter = getTransporter();
    const info = await transporter.sendMail({
      from: `${fromName} <${fromAddress}>`,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      replyTo: input.replyTo,
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    });

    const messageId = typeof info.messageId === "string" ? info.messageId : "";

    await supabase.from("email_log").insert({
      organization_id: input.organizationId,
      member_id: input.memberId ?? null,
      recipient: input.to,
      email_type: input.emailType,
      subject: input.subject,
      status: "sent",
      provider_message_id: messageId || null,
    });

    return { ok: true, messageId };
  } catch (err) {
    const message = describeEmailError(err);

    await supabase.from("email_log").insert({
      organization_id: input.organizationId,
      member_id: input.memberId ?? null,
      recipient: input.to,
      email_type: input.emailType,
      subject: input.subject,
      status: "failed",
      error_message: message,
    });

    return { ok: false, error: message };
  }
}
