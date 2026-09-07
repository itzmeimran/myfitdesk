import "server-only";
import { createClient } from "@/core/db/server-client";
import { WHATSAPP_TEMPLATES, resolveTemplateVariables, type WhatsAppTemplateKey } from "@/features/whatsapp/templates";
import { MetaGraphError, sendTemplateMessage } from "@/features/whatsapp/server/graph-client";
import { resolveSendCredentials } from "@/features/whatsapp/server/token";
import { loadWhatsAppSecret } from "@/features/whatsapp/server/secrets";
import { describeMetaError } from "@/features/whatsapp/errors";
import { checkRateLimit } from "@/core/rate-limit";

export type SendWhatsAppMessageInput = {
  /** Always the caller's own ctx.organization.id from getSessionContext() —
   * never accept this from a client-supplied field. */
  organizationId: string;
  memberId?: string | null;
  recipientPhoneE164: string;
  template: WhatsAppTemplateKey;
  variables: string[];
};

export type SendWhatsAppMessageResult = { ok: true; messageId: string } | { ok: false; error: string };

/**
 * The single entry point for sending a WhatsApp message anywhere in this
 * app. Isolated here specifically so future triggers — membership
 * created/expiring/expired, payment success/failed/reminder, birthday,
 * attendance (see CLAUDE.md "Not built yet") — only ever need to call this
 * function with a template key and variables, never touch the Graph API,
 * token storage, or template plumbing directly.
 *
 * Runs the same "identify tenant → load integration → verify active →
 * send → record result" sequence Feature 6 describes, every time.
 */
export async function sendWhatsAppMessage(input: SendWhatsAppMessageInput): Promise<SendWhatsAppMessageResult> {
  if (!(await checkRateLimit(`whatsapp:send:${input.organizationId}`, 30, 60 * 1000))) {
    return { ok: false, error: "Too many WhatsApp messages sent in the last minute. Try again shortly." };
  }

  const supabase = await createClient();
  const { data: integration, error: loadError } = await supabase
    .from("whatsapp_integrations")
    .select("status, phone_number_id")
    .eq("organization_id", input.organizationId)
    .maybeSingle();

  if (loadError) {
    return { ok: false, error: `Couldn't load the WhatsApp connection: ${loadError.message}` };
  }
  if (!integration || integration.status !== "connected" || !integration.phone_number_id) {
    return { ok: false, error: "WhatsApp isn't connected for this gym yet. Connect it in Settings." };
  }

  let variables: string[];
  try {
    variables = resolveTemplateVariables(input.template, input.variables);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid template variables." };
  }

  const templateDef = WHATSAPP_TEMPLATES[input.template];

  try {
    // Owner-only since migration 0046 (audit M-14). Nothing calls this
    // function yet; when a staff-triggered send is built it must resolve
    // its token through a service-client path (as the reminders cron
    // does), not the caller's own client.
    const secret = await loadWhatsAppSecret(supabase, input.organizationId);
    const { accessToken } = await resolveSendCredentials(secret);
    const result = await sendTemplateMessage({
      phoneNumberId: integration.phone_number_id,
      accessToken,
      to: input.recipientPhoneE164,
      templateName: templateDef.name,
      languageCode: templateDef.language,
      bodyParameters: variables,
    });

    await supabase.from("whatsapp_messages").insert({
      organization_id: input.organizationId,
      member_id: input.memberId ?? null,
      phone_number_e164: input.recipientPhoneE164,
      template_name: templateDef.name,
      message_type: "template",
      status: "sent",
      meta_message_id: result.metaMessageId,
      sent_at: new Date().toISOString(),
    });

    return { ok: true, messageId: result.metaMessageId };
  } catch (err) {
    const message = err instanceof MetaGraphError
      ? describeMetaError(err.code, err.message)
      : "Couldn't send this WhatsApp message.";

    await supabase.from("whatsapp_messages").insert({
      organization_id: input.organizationId,
      member_id: input.memberId ?? null,
      phone_number_e164: input.recipientPhoneE164,
      template_name: templateDef.name,
      message_type: "template",
      status: "failed",
      error_code: err instanceof MetaGraphError && err.code !== undefined ? String(err.code) : null,
      error_message: message,
    });

    return { ok: false, error: message };
  }
}
