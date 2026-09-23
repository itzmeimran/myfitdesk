import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { createClient } from "@/core/db/server-client";
import { WHATSAPP_TEMPLATES, resolveTemplateVariables, type WhatsAppTemplateKey } from "@/features/whatsapp/templates";
import { MetaGraphError, sendTemplateMessage } from "@/features/whatsapp/server/graph-client";
import { resolveSendCredentials } from "@/features/whatsapp/server/token";
import { loadWhatsAppSecret } from "@/features/whatsapp/server/secrets";
import { describeMetaError } from "@/features/whatsapp/errors";
import { checkRateLimit } from "@/core/rate-limit";
import { consumeWhatsAppCredits, getWhatsAppCreditRate, type WhatsAppMessageCategory } from "@/features/whatsapp/credits";

type Client = SupabaseClient<Database>;

export type SendWhatsAppMessageInput = {
  /** Always the caller's own ctx.organization.id from getSessionContext() —
   * never accept this from a client-supplied field. */
  organizationId: string;
  memberId?: string | null;
  recipientPhoneE164: string;
  template: WhatsAppTemplateKey;
  variables: string[];
  /** Determines the credit cost (whatsapp_credit_rates) — defaults to
   * 'utility', the cheapest and most common category (renewal/expiry/
   * payment notices are all service messages, not marketing). */
  category?: WhatsAppMessageCategory;
  /** Who initiated this send — purely descriptive, for the admin dashboard
   * and reporting; never affects behavior. */
  origin?: "single" | "bulk";
  /** The membership term this message is about, when there is one — e.g. a
   * manual Expiry Watch send. Recorded on the row so "was this member
   * already messaged about *this* expiry?" can be answered by querying
   * whatsapp_messages per subscription, the same way the automated
   * cron-reminder ladder (migration 0069) already keys its own dedupe on
   * subscription_id + reminder_due_date — this just reuses those columns
   * for a manual send instead of leaving them null. */
  subscriptionId?: string | null;
  reminderDueDate?: string | null;
};

export type SendWhatsAppMessageResult = { ok: true; messageId: string } | { ok: false; error: string };

type ConnectedIntegration = { phoneNumberId: string };

async function loadConnectedIntegration(
  supabase: Client,
  organizationId: string,
): Promise<{ ok: true; integration: ConnectedIntegration } | { ok: false; error: string }> {
  const { data: integration, error } = await supabase
    .from("whatsapp_integrations")
    .select("status, phone_number_id")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) return { ok: false, error: `Couldn't load the WhatsApp connection: ${error.message}` };
  if (!integration || integration.status !== "connected" || !integration.phone_number_id) {
    return { ok: false, error: "WhatsApp isn't connected for this gym yet. Connect it in Settings." };
  }
  return { ok: true, integration: { phoneNumberId: integration.phone_number_id } };
}

/**
 * The one place that actually calls Meta — shared by the synchronous
 * "send now" path (sendWhatsAppMessage) and the queue worker
 * (dispatchQueuedWhatsAppMessage), so credential resolution and the Graph
 * API call itself can never drift between the two.
 */
async function callMeta(
  supabase: Client,
  organizationId: string,
  integration: ConnectedIntegration,
  templateDef: (typeof WHATSAPP_TEMPLATES)[WhatsAppTemplateKey],
  variables: string[],
  recipientPhoneE164: string,
): Promise<{ metaMessageId: string }> {
  const secret = await loadWhatsAppSecret(supabase, organizationId);
  const { accessToken } = await resolveSendCredentials(secret);
  return sendTemplateMessage({
    phoneNumberId: integration.phoneNumberId,
    accessToken,
    to: recipientPhoneE164,
    templateName: templateDef.name,
    languageCode: templateDef.language,
    bodyParameters: variables,
  });
}

/**
 * The single entry point for sending a WhatsApp message *right now*
 * anywhere in this app (single sends from a member's page, and each
 * recipient inside a bulk-communications batch). Isolated here specifically
 * so future triggers — membership created/expiring/expired, payment
 * success/failed/reminder, birthday, attendance — only ever need to call
 * this function with a template key and variables, never touch the Graph
 * API, token storage, credits, or template plumbing directly.
 *
 * Runs "identify tenant → load integration → verify active → check credits
 * → send → record result → deduct credits" every time. For an *automated,
 * retryable* send (the expiry-reminder cron), use the queue instead —
 * enqueueWhatsAppReminder + dispatchQueuedWhatsAppMessage — which adds
 * backoff/retry on top of this same callMeta/credits core.
 */
export async function sendWhatsAppMessage(input: SendWhatsAppMessageInput): Promise<SendWhatsAppMessageResult> {
  if (!(await checkRateLimit(`whatsapp:send:${input.organizationId}`, 30, 60 * 1000))) {
    return { ok: false, error: "Too many WhatsApp messages sent in the last minute. Try again shortly." };
  }

  const supabase = await createClient();
  const loaded = await loadConnectedIntegration(supabase, input.organizationId);
  if (!loaded.ok) return { ok: false, error: loaded.error };

  let variables: string[];
  try {
    variables = resolveTemplateVariables(input.template, input.variables);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid template variables." };
  }

  const templateDef = WHATSAPP_TEMPLATES[input.template];
  // The template's own registry entry is the default, not a bare "utility"
  // literal — a caller can still override it, but nothing has ever needed
  // to, since every template in the registry today genuinely is "utility".
  // This is what keeps the credit cost a caller pays in sync with what the
  // Templates tab displays for the same template, from one registry instead
  // of two independent guesses.
  const category: WhatsAppMessageCategory = input.category ?? templateDef.category;

  // Insert the message row first (status='processing') so credit
  // consumption has a stable id to key off of before any Meta call is
  // made — a message that can't be paid for is never sent.
  const { data: row, error: insertError } = await supabase
    .from("whatsapp_messages")
    .insert({
      organization_id: input.organizationId,
      member_id: input.memberId ?? null,
      phone_number_e164: input.recipientPhoneE164,
      template_name: templateDef.name,
      message_type: "template",
      status: "processing",
      category,
      origin: input.origin ?? "single",
      payload: { variables },
      attempts: 1,
      subscription_id: input.subscriptionId ?? null,
      reminder_due_date: input.reminderDueDate ?? null,
    })
    .select("id")
    .single();

  if (insertError || !row) {
    return { ok: false, error: `Couldn't record this WhatsApp message: ${insertError?.message ?? "unknown error"}` };
  }

  const rate = await getWhatsAppCreditRate(supabase, category);
  const credit = await consumeWhatsAppCredits(supabase, input.organizationId, row.id, category);
  if (!credit.ok) {
    await supabase
      .from("whatsapp_messages")
      .update({ status: "failed", failed_at: new Date().toISOString(), error_message: credit.error })
      .eq("id", row.id);
    return { ok: false, error: credit.error };
  }

  try {
    const result = await callMeta(supabase, input.organizationId, loaded.integration, templateDef, variables, input.recipientPhoneE164);

    await supabase
      .from("whatsapp_messages")
      .update({
        status: "sent",
        meta_message_id: result.metaMessageId,
        sent_at: new Date().toISOString(),
        credits_used: rate,
      })
      .eq("id", row.id);

    return { ok: true, messageId: result.metaMessageId };
  } catch (err) {
    const message = err instanceof MetaGraphError ? describeMetaError(err.code, err.message) : "Couldn't send this WhatsApp message.";

    await supabase
      .from("whatsapp_messages")
      .update({
        status: "failed",
        failed_at: new Date().toISOString(),
        error_code: err instanceof MetaGraphError && err.code !== undefined ? String(err.code) : null,
        error_message: message,
        // The credit was already spent above (a Meta failure after a
        // confirmed deduction is not refunded — see credits.ts's own
        // doc comment on why this app doesn't implement refunds).
        credits_used: rate,
      })
      .eq("id", row.id);

    return { ok: false, error: message };
  }
}
