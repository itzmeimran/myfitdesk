import "server-only";
import { withMessageContent } from "./message-content";
import { readContentTemplate } from "./server/message-content";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { createClient } from "@/core/db/server-client";
import { WHATSAPP_TEMPLATES, resolveTemplateVariables, type WhatsAppTemplateKey } from "@/features/whatsapp/templates";
import { MetaGraphError, sendNamedTemplateMessage, sendTemplateMessage } from "@/features/whatsapp/server/graph-client";
import { describeMetaError } from "@/features/whatsapp/errors";
import { checkRateLimit } from "@/core/rate-limit";
import { consumeWhatsAppCredits, getWhatsAppCreditRate, type WhatsAppMessageCategory } from "@/features/whatsapp/credits";
import {
  ensureManagedWebhookSubscription,
  resolveWhatsAppSender,
  type ResolvedWhatsAppSender,
} from "@/features/whatsapp/server/sender-resolution";
import {
  findManagedMappingForInternalKey,
  isManagedTemplateSendable,
} from "@/features/whatsapp/meta-managed-templates";
import { isMissingColumnError } from "@/core/db/missing-table";
import { isWhatsAppContactOptedOut } from "@/features/whatsapp/contact-preferences";

type Client = SupabaseClient<Database>;

export type SendWhatsAppMessageInput = {
  /** Always the caller's own ctx.organization.id from getSessionContext() —
   * never accept this from a client-supplied field. */
  organizationId: string;
  memberId?: string | null;
  recipientPhoneE164: string;
  template: WhatsAppTemplateKey;
  /** Positional `{{1}}, {{2}}, …` values — what every OWN_WABA send uses
   * (a gym's own template, whatever shape it was approved with), and the
   * fallback for a managed send whose mapping is positional-format. */
  variables: string[];
  /** NAMED `{{variable_name}}` values, keyed by Meta's own approved
   * parameter names (see meta-managed-templates.ts). Only consulted for a
   * MANAGED send whose resolved mapping is `parameterFormat: "named"` —
   * ignored entirely for OWN_WABA, which never has evidence of named-vs-
   * positional shape for a gym's own template. Optional so every existing
   * caller (which only ever sends OWN_WABA-shaped positional templates)
   * needs no change. */
  namedVariables?: Record<string, string>;
  /** Determines the credit cost (whatsapp_credit_rates). Ignored for a
   * MANAGED send with a known mapping — that mapping's own `metaCategory`
   * is Meta's real, confirmed classification and must not be second-guessed
   * by a caller-supplied default (spec: "use the actual configured DB
   * rates... template category should determine the... cost"). Still used
   * as-is for OWN_WABA, where this app has no way to know a gym's own
   * template's real Meta category. Defaults to 'utility'. */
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
  reminderOffsetDays?: number | null;
};

export type SendWhatsAppMessageResult = { ok: true; messageId: string } | { ok: false; error: string };

/**
 * Whether this member may be sent a WhatsApp message at all — the
 * consent check every send path must pass before anything else (spec
 * section 11). `null` (member not found / lookup failed) is treated as
 * "no consent info available", which blocks the send rather than assuming
 * consent — same degrade-closed reasoning as
 * resolveAutoNotificationState's own gating.
 */
async function memberHasWhatsAppConsent(supabase: Client, organizationId: string, memberId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("members")
    .select("whatsapp_opt_out, status, deleted_at")
    .eq("organization_id", organizationId)
    .eq("id", memberId)
    .maybeSingle();
  if (error) {
    // Migration 0075 not applied yet on this deployment — degrade to
    // "consented" (the pre-0075 behavior for every existing member) rather
    // than blocking every send because a column doesn't exist yet.
    if (isMissingColumnError(error)) return true;
    return false;
  }
  if (!data) return false;
  return data.deleted_at === null && data.status === "active" && data.whatsapp_opt_out !== true;
}

type ResolvedTemplatePayload =
  | {
      ok: true;
      metaTemplateName: string;
      metaLanguage: string;
      category: WhatsAppMessageCategory;
      parameterFormat: "positional" | "named";
      positionalValues: string[] | null;
      namedValues: Record<string, string> | null;
      /** Set when this template's approved definition has an IMAGE header
       * that must be rendered and uploaded before sending — see
       * `ManagedTemplateMapping.headerImage` (meta-managed-templates.ts).
       * `resolveTemplatePayload` only reports which image is needed; it
       * cannot build one itself (that's async DB/network work, and this
       * function is deliberately synchronous/pure) — the caller that
       * actually talks to Meta is responsible for resolving it first. */
      headerImage?: "payment_receipt";
      /** Same idea for a template with a PDF header (the product-sale invoice). */
      headerDocument?: "inventory_invoice";
    }
  | { ok: false; error: string };

/**
 * "Given this internal template key and this resolved sender, what does
 * this app actually send to Meta?" — the one place that decides between a
 * gym's own OWN_WABA template (whatever it's named/shaped — trusted as-is,
 * exactly as before this pass) and MyFitDesk's managed-WABA mapping (only
 * ever a KNOWN, APPROVED real Meta template — see meta-managed-templates.ts).
 * Shared by the synchronous send below and the queue's retryable dispatch,
 * so the two can never resolve a different payload for the same
 * (template, sender mode) pair.
 */
export function resolveTemplatePayload(
  templateKey: WhatsAppTemplateKey,
  sender: ResolvedWhatsAppSender,
  input: { variables: string[]; namedVariables?: Record<string, string>; category?: WhatsAppMessageCategory },
): ResolvedTemplatePayload {
  if (sender.mode === "own_waba") {
    // The new welcome contract is explicitly NAMED on every WABA. Keep all
    // historical gym-owned templates positional, but do not downgrade these
    // six named values to {{1}}..{{6}} for a connected gym sender.
    if (templateKey === "welcome_member" && input.namedVariables) {
      const required = [
        "member_name",
        "gym_name",
        "member_id",
        "plan_name",
        "date_of_joining",
        "expiry_date",
      ] as const;
      const missing = required.filter((name) => !input.namedVariables?.[name]);
      if (missing.length > 0) {
        return { ok: false, error: `This message is missing required values: ${missing.join(", ")}.` };
      }
      const templateDef = WHATSAPP_TEMPLATES[templateKey];
      return {
        ok: true,
        metaTemplateName: templateDef.name,
        metaLanguage: templateDef.language,
        category: templateDef.category,
        parameterFormat: "named",
        positionalValues: null,
        namedValues: Object.fromEntries(required.map((name) => [name, input.namedVariables![name]])),
      };
    }
    let variables: string[];
    try {
      variables = resolveTemplateVariables(templateKey, input.variables);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Invalid template variables." };
    }
    const templateDef = WHATSAPP_TEMPLATES[templateKey];
    return {
      ok: true,
      metaTemplateName: templateDef.name,
      metaLanguage: templateDef.language,
      // The internal registry's own category (templates.ts) is the default,
      // not a bare "utility" literal — a caller can still override it, but
      // nothing has ever needed to, since every template in the registry
      // today genuinely is "utility". Keeps the credit cost a gym's own-WABA
      // send pays in sync with what the Templates tab displays for the same
      // template, from one registry instead of two independent guesses.
      category: input.category ?? templateDef.category,
      parameterFormat: "positional",
      positionalValues: variables,
      namedValues: null,
    };
  }

  // sender.mode === "managed"
  const mapping = findManagedMappingForInternalKey(templateKey);
  if (!isManagedTemplateSendable(mapping)) {
    return {
      ok: false,
      error: mapping
        ? "This message type is waiting for Meta's approval on MyFitDesk's shared WhatsApp number — it can't be sent yet."
        : "This message type isn't available through MyFitDesk's shared WhatsApp number.",
    };
  }

  if (mapping.parameterFormat === "named") {
    const named = input.namedVariables;
    // A template with a `headerImage` marker gets its full named-parameter
    // set (and its header) built fresh at dispatch time — see
    // `buildPaymentReceiptSend`/the `resolved.headerImage` branch in
    // queue.ts — not validated from whatever was known at enqueue time.
    // `sendAutoPaymentReceipt` only has name/amount/gym on hand when it
    // enqueues; the rest (plan, period, method, receipt number) is looked
    // up fresh, same as the sender/credit checks around it already are.
    if (!mapping.headerImage && !mapping.headerDocument) {
      if (!named) {
        return { ok: false, error: "This message is missing the values it needs to send." };
      }
      const missing = mapping.namedParameters?.filter((name) => !(name in named)) ?? [];
      if (missing.length > 0) {
        return { ok: false, error: `This message is missing required values: ${missing.join(", ")}.` };
      }
    }
    return {
      ok: true,
      metaTemplateName: mapping.metaTemplateName,
      metaLanguage: mapping.metaLanguage,
      category: mapping.metaCategory,
      parameterFormat: "named",
      positionalValues: null,
      namedValues: named ?? null,
      headerImage: mapping.headerImage,
      headerDocument: mapping.headerDocument,
    };
  }

  return {
    ok: true,
    metaTemplateName: mapping.metaTemplateName,
    metaLanguage: mapping.metaLanguage,
    category: mapping.metaCategory,
    parameterFormat: "positional",
    positionalValues: input.variables,
    namedValues: null,
    headerImage: mapping.headerImage,
    headerDocument: mapping.headerDocument,
  };
}

async function callMeta(
  supabase: Client,
  sender: ResolvedWhatsAppSender,
  payload: Extract<ResolvedTemplatePayload, { ok: true }>,
  recipientPhoneE164: string,
): Promise<{ metaMessageId: string }> {
  if (sender.mode === "none") throw new Error("No WhatsApp sender resolved.");

  try {
    await ensureManagedWebhookSubscription(sender, supabase);
  } catch (error) {
    console.error(
      "Failed to subscribe the managed WhatsApp WABA to webhook events",
      error instanceof Error ? error.message : error,
    );
  }

  if (payload.parameterFormat === "named" && payload.namedValues) {
    return sendNamedTemplateMessage({
      phoneNumberId: sender.phoneNumberId,
      accessToken: sender.accessToken,
      to: recipientPhoneE164,
      templateName: payload.metaTemplateName,
      languageCode: payload.metaLanguage,
      namedParameters: payload.namedValues,
    });
  }
  return sendTemplateMessage({
    phoneNumberId: sender.phoneNumberId,
    accessToken: sender.accessToken,
    to: recipientPhoneE164,
    templateName: payload.metaTemplateName,
    languageCode: payload.metaLanguage,
    bodyParameters: payload.positionalValues ?? [],
  });
}

/**
 * The single entry point for sending a WhatsApp message *right now*
 * anywhere in this app (single sends from a member's page, and each
 * recipient inside a bulk-communications batch). Isolated here specifically
 * so future triggers — membership created/expiring/expired, payment
 * success/failed/reminder, birthday, attendance — only ever need to call
 * this function with a template key and variables, never touch the Graph
 * API, token storage, credits, sender resolution, or template plumbing
 * directly.
 *
 * Runs "identify tenant → check consent → resolve sender (own gym WABA, or
 * MyFitDesk's managed WABA as a fallback) → resolve the actual Meta
 * template for that sender → check credits → send → record result → deduct
 * credits" every time. For an *automated, retryable* send (the expiry-
 * reminder cron), use the queue instead — enqueueWhatsAppReminder +
 * dispatchQueuedWhatsAppMessage — which adds backoff/retry on top of this
 * same callMeta/credits core.
 */
export async function sendWhatsAppMessage(input: SendWhatsAppMessageInput): Promise<SendWhatsAppMessageResult> {
  if (!(await checkRateLimit(`whatsapp:send:${input.organizationId}`, 30, 60 * 1000))) {
    return { ok: false, error: "Too many WhatsApp messages sent in the last minute. Try again shortly." };
  }

  const supabase = await createClient();

  const contactPreference = await isWhatsAppContactOptedOut(
    supabase,
    input.organizationId,
    input.recipientPhoneE164,
  );
  if (contactPreference.error) {
    return { ok: false, error: "Couldn't recheck WhatsApp permission. Try again shortly." };
  }
  if (contactPreference.optedOut) {
    return { ok: false, error: "This contact has opted out of WhatsApp messages." };
  }

  if (input.memberId) {
    const consented = await memberHasWhatsAppConsent(supabase, input.organizationId, input.memberId);
    if (!consented) {
      return { ok: false, error: "This member has opted out of WhatsApp messages." };
    }
  }

  const sender = await resolveWhatsAppSender(supabase, input.organizationId);
  if (sender.mode === "none") return { ok: false, error: sender.reason };

  const resolved = resolveTemplatePayload(input.template, sender, {
    variables: input.variables,
    namedVariables: input.namedVariables,
    category: input.category,
  });
  if (!resolved.ok) return { ok: false, error: resolved.error };

  const template = await readContentTemplate(sender, resolved.metaTemplateName, resolved.metaLanguage);
  const payload = withMessageContent(
    { variables: resolved.positionalValues ?? [], namedVariables: resolved.namedValues ?? undefined },
    template, resolved.namedValues ?? resolved.positionalValues ?? [],
  );

  // Insert the message row first (status='processing') so credit
  // consumption has a stable id to key off of before any Meta call is
  // made — a message that can't be paid for is never sent.
  //
  // `locked_at` MUST be set here, matching enqueueAutoReceipt's own insert
  // (queue.ts) exactly. claim_whatsapp_queue_batch's stale-lock recovery
  // (migration 0063) only ever re-claims a 'processing' row whose
  // `locked_at is not null` — a row inserted without it is invisible to
  // that recovery forever. This was the actual bug behind messages stuck
  // showing "Sending" indefinitely in the WhatsApp message history: if
  // callMeta below hangs (Meta/network stall, no fetch timeout previously
  // existed — see graph-client.ts) and the serverless function is killed
  // by the platform before the catch block runs, the row was permanently
  // orphaned in 'processing' with no lock timestamp for the queue worker
  // to ever find. Setting `locked_at` here means the same 15-minute
  // stale-lock sweep that already recovers a crashed queue dispatch also
  // recovers a crashed single/manual send.
  const insertedAt = new Date().toISOString();
  const { data: row, error: insertError } = await supabase
    .from("whatsapp_messages")
    .insert({
      organization_id: input.organizationId,
      member_id: input.memberId ?? null,
      phone_number_e164: input.recipientPhoneE164,
      template_name: resolved.metaTemplateName,
      template_key: input.template,
      sender_mode: sender.mode,
      message_type: "template",
      status: "processing",
      locked_at: insertedAt,
      category: resolved.category,
      origin: input.origin ?? "single",
      payload,
      attempts: 1,
      subscription_id: input.subscriptionId ?? null,
      reminder_due_date: input.reminderDueDate ?? null,
      reminder_offset_days: input.reminderOffsetDays ?? null,
    })
    .select("id")
    .single();

  if (insertError || !row) {
    if (insertError?.code === "23505" && input.reminderDueDate) return {ok:false,error:"This reminder is already handled or in progress. Refresh to see its status."};
    return { ok: false, error: `Couldn't record this WhatsApp message: ${insertError?.message ?? "unknown error"}` };
  }

  const rate = await getWhatsAppCreditRate(supabase, resolved.category);
  const credit = await consumeWhatsAppCredits(supabase, input.organizationId, row.id, resolved.category);
  if (!credit.ok) {
    await supabase
      .from("whatsapp_messages")
      .update({ status: "failed", failed_at: new Date().toISOString(), error_message: credit.error })
      .eq("id", row.id);
    return { ok: false, error: credit.error };
  }

  try {
    const result = await callMeta(supabase, sender, resolved, input.recipientPhoneE164);

    const { data: advanced, error: advanceError } = await supabase
      .from("whatsapp_messages")
      .update({
        status: "sent",
        meta_message_id: result.metaMessageId,
        sent_at: new Date().toISOString(),
        credits_used: rate,
      })
      .eq("id", row.id)
      .in("status", ["queued", "processing"])
      .select("id");
    if (advanceError) console.error("Couldn't record the accepted WhatsApp message", advanceError.message);
    if (!advanceError && !advanced?.length) {
      // A callback can settle the message before the Graph response arrives.
      // Keep that final status; the refund trigger also keeps credits at zero.
      const { error: metadataError } = await supabase
        .from("whatsapp_messages")
        .update({ meta_message_id: result.metaMessageId, sent_at: new Date().toISOString(), credits_used: rate })
        .eq("id", row.id);
      if (metadataError) console.error("Couldn't record WhatsApp send metadata", metadataError.message);
    }

    return { ok: true, messageId: result.metaMessageId };
  } catch (err) {
    const message = err instanceof MetaGraphError ? describeMetaError(err.code, err.message) : "Couldn't send this WhatsApp message.";

    const { recordWhatsAppSendFailure } = await import("@/core/whatsapp/record-send-failure");
    await recordWhatsAppSendFailure({
      organizationId: input.organizationId,
      messageId: row.id,
      errorCode: err instanceof MetaGraphError && err.code !== undefined ? String(err.code) : null,
      errorMessage: message,
    });

    return { ok: false, error: message };
  }
}
