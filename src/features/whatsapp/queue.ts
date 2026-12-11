import "server-only";
import { withMessageContent } from "./message-content";
import { MessageAlreadySettled, readContentTemplate, saveDispatchContent } from "./server/message-content";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { WHATSAPP_TEMPLATES, type WhatsAppTemplateKey } from "@/features/whatsapp/templates";
import {
  getTemplateBodyParameterCount,
  getTemplateBodyParameterNames,
  getWabaPhoneNumberIds,
  getWhatsAppTemplateMetadata,
  MetaGraphError,
  sendNamedTemplateMessage,
  sendTemplateMessage,
  templateHasDocumentHeader,
  templateHasImageHeader,
  type WhatsAppTemplateMetadata,
} from "@/features/whatsapp/server/graph-client";
import { describeMetaError } from "@/features/whatsapp/errors";
import { consumeWhatsAppCredits, getWhatsAppCreditRate, type WhatsAppMessageCategory } from "@/features/whatsapp/credits";
import { checkRateLimit } from "@/core/rate-limit";
import { isMissingFunctionError } from "@/core/db/missing-table";
import { ensureManagedWebhookSubscription, resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { resolveTemplatePayload } from "@/features/whatsapp/messaging-service";
import { buildPaymentReceiptSend } from "@/features/whatsapp/payment-receipt-image";
import { buildInventoryInvoiceSend } from "@/features/whatsapp/invoice-whatsapp";
import { findManagedMappingForInternalKey } from "@/features/whatsapp/meta-managed-templates";
import {
  dispatchOwnerNotificationToMeta,
  OwnerNotificationSkipError,
} from "@/features/owner-notifications/dispatch";
import { isWhatsAppContactOptedOut } from "@/features/whatsapp/contact-preferences";

/**
 * The retryable half of WhatsApp sending — used only by the automated
 * expiry-reminder cron (src/app/api/cron/whatsapp-reminders,
 * src/app/api/cron/whatsapp-queue). Every function here takes an explicit
 * Supabase client rather than resolving one itself, so it works identically
 * whether the caller holds a service-role client (no signed-in user, the
 * cron's own situation) or an RLS-scoped one (a future admin "retry now"
 * button) — this module lives inside features/** and therefore cannot
 * import the service client itself (see eslint.config.mjs), so dependency
 * injection is the only option, not just a style choice.
 *
 * sendWhatsAppMessage (messaging-service.ts) stays the synchronous,
 * non-retrying "send now" path for single/bulk sends — this module doesn't
 * replace it, it adds the queue lifecycle (queued → processing →
 * sent/failed, with backoff) on top of the same callMeta/credits core.
 */

type Client = SupabaseClient<Database>;

// A Graph request is bounded to 20 seconds (graph-client.ts), but the lease
// also covers an inherently ambiguous external-API case: Meta can accept a
// send even when the process loses the response or dies before persisting the
// returned message id. Every queued send now includes its row id as signed
// callback data, giving the webhook time to reconcile that accepted send
// before stale-lock recovery is allowed to send it again. Explicit failures
// release/requeue themselves and do not wait out this lease.
const QUEUE_STALE_LOCK_MINUTES = 15;

export type QueuedMessageRow = {
  id: string;
  organization_id: string;
  member_id: string | null;
  /** The payment this row is a receipt for — only ever set on an
   * `origin: 'auto_receipt'` row (see auto-notifications.ts). Needed here
   * to build the `membership_payment_receipt` template's header image and
   * body variables at dispatch time (see the `resolved.headerImage`
   * branch below) — never used for any other template. */
  payment_id?: string | null;
  /** The product-sale invoice this row delivers — only ever set on an
   * `origin: 'auto_invoice'` row (see invoice-whatsapp.ts). */
  invoice_id?: string | null;
  subscription_id?: string | null;
  reminder_due_date?: string | null;
  reminder_offset_days?: number | null;
  phone_number_e164: string;
  template_name: string | null;
  /** This app's own internal template key (migration 0075) — the
   * dispatcher's preferred way to know which template this row is about,
   * since template_name is re-resolved per sender mode at dispatch time and
   * can therefore differ from what was stored at enqueue time. Null for a
   * row written before this column existed; dispatch falls back to
   * matching `template_name` against WHATSAPP_TEMPLATES for those. */
  template_key: string | null;
  category: "utility" | "marketing" | "authentication";
  attempts: number;
  max_attempts: number;
  payload: Record<string, unknown> | null;
  bulk_run_id?: string | null;
  bulk_recipient_id?: string | null;
  origin?: "single" | "bulk" | "cron_reminder" | "auto_receipt" | "auto_invoice" | "auto_welcome" | "owner_notification" | "webhook_inbound";
  recipient_user_id?: string | null;
  notification_type?: string | null;
  scheduled_for?: string | null;
  idempotency_key?: string | null;
  deep_link?: string | null;
  web_fallback_url?: string | null;
};

type BroadcastTemplatePayload = {
  name: string;
  language: string;
  parameterFormat: "named" | "positional";
  namedVariables?: Record<string, string>;
  positionalValues?: string[];
};

function readBroadcastTemplatePayload(payload: Record<string, unknown> | null): BroadcastTemplatePayload | null {
  const raw = payload?.broadcastTemplate;
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.name !== "string" || typeof value.language !== "string") return null;
  if (value.parameterFormat !== "named" && value.parameterFormat !== "positional") return null;
  return {
    name: value.name,
    language: value.language,
    parameterFormat: value.parameterFormat,
    namedVariables:
      value.namedVariables && typeof value.namedVariables === "object"
        ? (value.namedVariables as Record<string, string>)
        : undefined,
    positionalValues: Array.isArray(value.positionalValues)
      ? value.positionalValues.filter((entry): entry is string => typeof entry === "string")
      : undefined,
  };
}

/**
 * Claims up to `batchSize` currently-due rows for processing, via the
 * claim_whatsapp_queue_batch RPC (migration 0063).
 *
 * This was previously an UPDATE ... .eq("status","queued") ... .limit(n)
 * issued straight through PostgREST. It did not work: **PostgREST ignores
 * `limit` on an UPDATE** — measured against this project's own API, a claim
 * asking for 2 of 5 queued rows updated and returned all 5, with and
 * without an accompanying `order`. Every "bounded batch" therefore claimed
 * the whole backlog in one statement, which made batchSize and maxBatches
 * decorative and meant a single timed-out invocation stranded every queued
 * message in 'processing' with nothing to recover it.
 *
 * The RPC uses FOR UPDATE SKIP LOCKED, which cannot be expressed through
 * PostgREST at all: it enforces the limit, lets two concurrent workers
 * claim disjoint sets without blocking each other, and folds in recovery of
 * rows abandoned in 'processing' by an earlier crashed run.
 */
export async function claimWhatsAppQueueBatch(supabase: Client, batchSize: number): Promise<QueuedMessageRow[]> {
  const { data, error } = await supabase.rpc("claim_whatsapp_queue_batch", {
    p_batch_size: batchSize,
    p_stale_lock_minutes: QUEUE_STALE_LOCK_MINUTES,
  });

  if (error) {
    // A deployment that hasn't applied 0063 yet has no queue worker rather
    // than a silently unbounded one — the old path is not a safe fallback.
    if (isMissingFunctionError(error)) {
      throw new Error(
        "The WhatsApp queue worker needs migration 0063 (claim_whatsapp_queue_batch) applied before it can run.",
      );
    }
    throw new Error(`Couldn't claim WhatsApp queue rows: ${error.message}`);
  }
  return (data ?? []) as QueuedMessageRow[];
}

/**
 * Exponential backoff, capped at 30 minutes: 1m, 2m, 4m, 8m, 16m, 30m, 30m…
 * `attempt` is the attempt number that just failed (1-indexed) — the delay
 * is before the *next* attempt.
 */
export function computeBackoffMs(attempt: number): number {
  const CAP_MS = 30 * 60 * 1000;
  const BASE_MS = 60 * 1000;
  return Math.min(CAP_MS, BASE_MS * 2 ** Math.max(0, attempt - 1));
}

/**
 * Whether a Meta error code represents a transient condition worth
 * retrying (rate limiting, a temporary outage) versus a permanent one that
 * will never succeed on retry (bad template, bad recipient, revoked auth,
 * disconnected account). Codes per Meta's WhatsApp Cloud API error
 * reference — same source describeMetaError already uses.
 */
export function isTransientMetaError(code: number | undefined): boolean {
  if (code === undefined) return true; // network/timeout errors carry no Meta code — assume transient
  return code === 4 || code === 80007 || code === 1 || code === 2;
}

export type DispatchOutcome =
  | { outcome: "sent"; messageId: string }
  | { outcome: "retrying"; nextAttemptAt: string }
  | { outcome: "failed"; error: string }
  | { outcome: "skipped"; error: string; insufficientCredits: boolean }
  | { outcome: "rate_limited" };

/**
 * Resolves one claimed queue row: checks the connection is still active,
 * verifies/consumes credits (only on the row's first attempt — a retry's
 * credit was already spent, see credits.ts), calls Meta, and updates the
 * row to its next state. Never throws — every failure path is recorded on
 * the row and returned, so a caller looping over a batch can't have one bad
 * row take down the rest.
 */
export async function dispatchQueuedWhatsAppMessage(supabase: Client, row: QueuedMessageRow): Promise<DispatchOutcome> {
  const lock = await supabase.rpc("organization_operation_locked", { p_organization_id: row.organization_id, p_lock_type: "block_whatsapp" });
  if (lock.error || lock.data) return { outcome: "skipped", error: "WhatsApp dispatch is paused until the next eligible claim.", insufficientCredits: false };
  if (row.bulk_run_id) {
    const campaign = await supabase.from("bulk_communication_runs").select("scheduled_at").eq("id", row.bulk_run_id).maybeSingle();
    const restriction = campaign.data?.scheduled_at ? await supabase.rpc("organization_operation_locked", {
      p_organization_id: row.organization_id, p_lock_type: "block_scheduled_broadcasts",
    }) : null;
    if (campaign.error || restriction?.error || restriction?.data) return { outcome: "skipped", error: "Campaign dispatch is paused.", insufficientCredits: false };
  }
  const isolation = await supabase.from("organizations").select("deletion_requested_at").eq("id", row.organization_id).maybeSingle();
  if (isolation.error || !isolation.data || isolation.data.deletion_requested_at) return { outcome: "skipped", error: "Gym access is unavailable or pending deletion.", insufficientCredits: false };
  const attemptNumber = row.attempts + 1;
  const nowIso = new Date().toISOString();

  // Same 30/minute-per-org budget sendWhatsAppMessage enforces for a "send
  // now" call — a large backlog draining through the queue must not exceed
  // it either. Hitting the limit costs nothing: the row goes straight back
  // to 'queued' with no attempt recorded, so the next batch (this run or
  // the next) picks it back up exactly as it was.
  if (!(await checkRateLimit(`whatsapp:send:${row.organization_id}`, 30, 60 * 1000))) {
    await supabase.from("whatsapp_messages").update({
      status: "queued", locked_at: null,
      next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
    }).eq("id", row.id);
    if (row.bulk_recipient_id) {
      await supabase.from("bulk_communication_recipients").update({ status: "pending", claimed_at: null }).eq("id", row.bulk_recipient_id);
    }
    return { outcome: "rate_limited" };
  }

  if (row.bulk_recipient_id) {
    await supabase
      .from("bulk_communication_recipients")
      .update({ status: "sending", claimed_at: nowIso })
      .eq("id", row.bulk_recipient_id);
  }

  const finishBulkRecipient = async (
    status: "sent" | "failed" | "skipped" | "pending",
    errorMessage: string | null = null,
    providerMessageId: string | null = null,
  ) => {
    if (!row.bulk_recipient_id) return;
    await supabase
      .from("bulk_communication_recipients")
      .update({
        status,
        error_message: errorMessage,
        provider_message_id: providerMessageId,
        attempted_at: status === "pending" ? null : new Date().toISOString(),
        claimed_at: null,
      })
      .eq("id", row.bulk_recipient_id);
    if (row.bulk_run_id && status !== "pending") {
      const { error } = await supabase.rpc("refresh_bulk_communication_run", { p_run_id: row.bulk_run_id });
      if (error) console.error("Failed to refresh WhatsApp broadcast progress", error.message);
    }
  };

  const fail = async (error: string, errorCode: string | null = null): Promise<DispatchOutcome> => {
    await supabase
      .from("whatsapp_messages")
      .update({ status: "failed", failed_at: nowIso, attempts: attemptNumber, error_code: errorCode, error_message: error })
      .eq("id", row.id);
    await finishBulkRecipient("failed", error);
    return { outcome: "failed", error };
  };

  /**
   * "Never attempted, never charged" — distinct from `fail`, which means
   * Meta rejected it. Insufficient credits is the case this exists for: the
   * message genuinely did not happen, no credit moved, and the row must NOT
   * keep holding its dedupe key, or buying credits an hour later could never
   * rescue that reminder (the unique indexes in migration 0069 exclude
   * status='skipped' precisely so it can be legitimately re-created).
   */
  const skip = async (error: string, insufficientCredits = false, errorCode: string | null = null): Promise<DispatchOutcome> => {
    await supabase
      .from("whatsapp_messages")
      .update({ status: "skipped", failed_at: nowIso, error_code: errorCode, error_message: error, next_attempt_at: null, locked_at: null })
      .eq("id", row.id);
    await finishBulkRecipient("skipped", error);
    return { outcome: "skipped", error, insufficientCredits };
  };

  const retry = async (error: string, errorCode: string | null, delayMs = computeBackoffMs(attemptNumber)): Promise<DispatchOutcome> => {
    // Preflight failures also consume the retry budget; they must not loop forever.
    if (attemptNumber >= row.max_attempts) return fail(error, errorCode);
    const nextAttemptAt = new Date(Date.now() + delayMs).toISOString();
    await supabase
      .from("whatsapp_messages")
      .update({ status: "queued", locked_at: null, attempts: attemptNumber, next_attempt_at: nextAttemptAt, error_code: errorCode, error_message: error })
      .eq("id", row.id);
    await finishBulkRecipient("pending");
    return { outcome: "retrying", nextAttemptAt };
  };

  // Phone-level suppression is the final guard for every queue origin,
  // including campaigns and jobs scheduled before a later STOP arrived.
  const contactPreference = await isWhatsAppContactOptedOut(
    supabase,
    row.organization_id,
    row.phone_number_e164,
  );
  if (contactPreference.error) {
    return retry("Couldn't recheck WhatsApp permission before sending.", null);
  }
  if (contactPreference.optedOut) {
    return skip("This contact has opted out of WhatsApp messages.", false, "CONTACT_OPTED_OUT");
  }

  /**
   * Persist a send Meta has accepted without ever walking a faster webhook
   * backwards (delivered/read -> sent). The callback carries row.id, so even
   * if this write fails completely the signed webhook can still attach the
   * provider id to the exact durable row during the stale-lock grace period.
   */
  const recordAcceptedSend = async (input: {
    metaMessageId: string;
    creditsUsed: number;
    category: QueuedMessageRow["category"];
    templateName: string;
    senderMode: "own_waba" | "managed";
  }): Promise<void> => {
    const accepted = {
      meta_message_id: input.metaMessageId,
      sent_at: nowIso,
      attempts: attemptNumber,
      credits_used: input.creditsUsed,
      category: input.category,
      template_name: input.templateName,
      sender_mode: input.senderMode,
      next_attempt_at: null,
      locked_at: null,
    };
    const { data: advanced, error: advanceError } = await supabase
      .from("whatsapp_messages")
      .update({ ...accepted, status: "sent" })
      .eq("id", row.id)
      .in("status", ["queued", "processing"])
      .select("id")
      .maybeSingle();

    if (advanceError) {
      console.error("Failed to record an accepted WhatsApp send", {
        messageId: row.id,
        metaMessageId: input.metaMessageId,
        error: advanceError.message,
      });
      return;
    }
    if (advanced) return;

    // The signed callback can beat the Graph response and already move the
    // row to delivered/read. Persist the remaining send metadata only.
    const { error: metadataError } = await supabase
      .from("whatsapp_messages")
      .update(accepted)
      .eq("id", row.id);
    if (metadataError) {
      console.error("Failed to attach WhatsApp send metadata after webhook reconciliation", {
        messageId: row.id,
        metaMessageId: input.metaMessageId,
        error: metadataError.message,
      });
    }
  };

  // Owner notifications are MyFitDesk platform-to-customer messages. They
  // intentionally bypass the gym's own WABA and the member-message credit
  // deduction, while still sharing this queue/history/retry/webhook
  // lifecycle. Daily brief eligibility (positive balance) is re-checked by
  // the owner dispatcher, but no 5/12-credit customer charge is consumed.
  if (row.origin === "owner_notification") {
    try {
      const result = await dispatchOwnerNotificationToMeta(supabase, row);
      await recordAcceptedSend({
        metaMessageId: result.metaMessageId,
        creditsUsed: 0,
        category: result.category,
        templateName: result.templateName,
        senderMode: "managed",
      });
      console.info("[owner-whatsapp] notification sent", {
        organizationId: row.organization_id,
        notificationType: row.notification_type,
        messageId: row.id,
      });
      return { outcome: "sent", messageId: result.metaMessageId };
    } catch (error) {
      if (error instanceof MessageAlreadySettled) return { outcome: "skipped", error: error.message, insufficientCredits: false };
      if (error instanceof OwnerNotificationSkipError) {
        console.info("[owner-whatsapp] notification skipped", {
          organizationId: row.organization_id,
          notificationType: row.notification_type,
          messageId: row.id,
          reason: error.reason,
        });
        return skip(error.message, false, error.reason);
      }
      const code = error instanceof MetaGraphError ? error.code : undefined;
      const message = error instanceof MetaGraphError
        ? describeMetaError(code, error.message)
        : "Couldn't send this owner WhatsApp notification.";
      const codeString = code === undefined ? null : String(code);
      console.error("[owner-whatsapp] notification send failed", {
        organizationId: row.organization_id,
        notificationType: row.notification_type,
        messageId: row.id,
        errorCode: codeString,
        retryable: isTransientMetaError(code),
      });
      if (attemptNumber < row.max_attempts && isTransientMetaError(code)) {
        // A timeout/network exception is ambiguous: Meta may have accepted
        // the message even though its response was lost. Give the signed
        // callback-data webhook time to reconcile the row before retrying.
        return retry(message, codeString, code === undefined ? 5 * 60 * 1000 : computeBackoffMs(attemptNumber));
      }
      return fail(message, codeString);
    }
  }

  // Re-checked at dispatch time, not just at enqueue: a member can opt out,
  // become inactive, or be archived while a message is waiting. A transient
  // database failure is retried rather than risking a send against stale
  // state; a missing/inactive member is safely skipped before credits move.
  if (row.member_id) {
    const { data: member, error: memberError } = await supabase
      .from("members")
      .select("whatsapp_opt_out, status, deleted_at")
      .eq("organization_id", row.organization_id)
      .eq("id", row.member_id)
      .maybeSingle();
    if (memberError) return retry("Couldn't recheck the member before sending.", null);
    if (!member || member.deleted_at !== null || member.status !== "active") {
      return skip("Member is archived or inactive; this message is no longer actionable.");
    }
    if (member.whatsapp_opt_out === true) {
      return skip("This member has opted out of WhatsApp messages.");
    }
  }

  if (row.origin === "auto_welcome") {
    const { data: integration, error: integrationError } = await supabase
      .from("whatsapp_integrations")
      .select("auto_notifications_enabled, welcome_enabled")
      .eq("organization_id", row.organization_id)
      .maybeSingle();
    if (integrationError) return retry("Couldn't recheck WhatsApp automation before sending the welcome.", null);
    if (!integration?.auto_notifications_enabled || !integration.welcome_enabled) {
      return skip("WhatsApp automation is off; the member welcome was not sent.", false, "AUTOMATION_DISABLED");
    }
  }

  if (row.origin === "auto_receipt") {
    if (!row.payment_id) return skip("Receipt payment is missing; nothing was sent.");
    const { data: payment, error: paymentError } = await supabase
      .from("payments")
      .select("status")
      .eq("organization_id", row.organization_id)
      .eq("id", row.payment_id)
      .maybeSingle();
    if (paymentError) return retry("Couldn't recheck the payment before sending its receipt.", null);
    if (payment?.status !== "succeeded") {
      return skip("Payment is no longer successful; the receipt was not sent.");
    }
  }

  if (row.origin === "auto_invoice") {
    if (!row.invoice_id) return skip("Invoice is missing; nothing was sent.");
    const { data: invoice, error: invoiceError } = await supabase
      .from("inventory_invoices")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("id", row.invoice_id)
      .maybeSingle();
    if (invoiceError) return retry("Couldn't recheck the invoice before sending it.", null);
    if (!invoice) return skip("The invoice no longer exists; nothing was sent.");
  }

  if ((row.origin === "cron_reminder" || row.origin === "single" && row.reminder_due_date) && row.subscription_id) {
    const { data: actionable, error: trackingError } = await (supabase as unknown as SupabaseClient).rpc("expiry_reminder_dispatch_allowed", {
      p_org: row.organization_id, p_sub: row.subscription_id, p_expiry: row.reminder_due_date, p_offset: row.reminder_offset_days,
    });
    if (trackingError) return retry("Couldn't recheck this reminder before sending.", null);
    if (!actionable) return skip("This reminder has been closed, completed or replaced by a renewal.");
    const { data: subscription, error: subscriptionError } = await supabase
      .from("member_subscriptions")
      .select("status, deleted_at")
      .eq("organization_id", row.organization_id)
      .eq("id", row.subscription_id)
      .maybeSingle();
    if (subscriptionError) return retry("Couldn't recheck the membership before sending its reminder.", null);
    if (!subscription || subscription.deleted_at !== null || subscription.status === "cancelled") {
      return skip("Membership is no longer actionable; this reminder was skipped.");
    }
  }

  // Resolved fresh on every dispatch — not trusted from enqueue time — since
  // an org's sender can change between the two (e.g. it connects its own
  // WABA while a reminder is still queued).
  const sender = await resolveWhatsAppSender(supabase, row.organization_id);
  if (sender.mode === "none") return fail(sender.reason);
  if (row.origin === "auto_invoice" && sender.mode !== "managed") {
    return skip("Automatic invoices are sent from MyFitDesk's WhatsApp number, not a gym's own number.");
  }
  try {
    await ensureManagedWebhookSubscription(sender, supabase);
  } catch (error) {
    // Delivery is still more important than observability. Keep sending, but
    // make the deployment/configuration failure visible in server logs so the
    // Health panel's missing-webhook state has an actionable counterpart.
    console.error(
      "Failed to subscribe the managed WhatsApp WABA to webhook events",
      error instanceof Error ? error.message : error,
    );
  }

  // `template_key` (migration 0075) is the app's own internal key, preferred
  // over matching `template_name` — a row written under MANAGED mode has
  // `template_name` set to the real Meta name (e.g.
  // "membership_expiry_reminder"), which WHATSAPP_TEMPLATES has no entry
  // for at all. Rows written before 0075 fall back to the old
  // name-matching lookup.
  const broadcastTemplate = readBroadcastTemplatePayload(row.payload);
  const templateKey =
    (row.template_key as WhatsAppTemplateKey | null) ??
    (Object.keys(WHATSAPP_TEMPLATES) as WhatsAppTemplateKey[]).find((key) => WHATSAPP_TEMPLATES[key].name === row.template_name);
  if (!templateKey && !broadcastTemplate) return fail(`Unknown WhatsApp template "${row.template_name}".`);

  const rawVariables = row.payload && Array.isArray((row.payload as { variables?: unknown }).variables)
    ? ((row.payload as { variables: unknown[] }).variables as string[])
    : [];
  const rawNamedVariables =
    row.payload && typeof (row.payload as { namedVariables?: unknown }).namedVariables === "object"
      ? ((row.payload as { namedVariables: Record<string, string> }).namedVariables ?? undefined)
      : undefined;

  const resolved = broadcastTemplate
    ? {
        ok: true as const,
        metaTemplateName: broadcastTemplate.name,
        metaLanguage: broadcastTemplate.language,
        category: row.category,
        parameterFormat: broadcastTemplate.parameterFormat,
        positionalValues: broadcastTemplate.positionalValues ?? null,
        namedValues: broadcastTemplate.namedVariables ?? null,
        headerImage: undefined,
        headerDocument: undefined,
      }
    : resolveTemplatePayload(templateKey as WhatsAppTemplateKey, sender, {
        variables: rawVariables,
        namedVariables: rawNamedVariables,
        category: row.category,
      });
  if (!resolved.ok) {
    // A managed mapping that isn't approved yet is the same shape as
    // "never attempted, never charged" as insufficient credits — retrying
    // it costs nothing, and once Meta approves the template a fresh
    // enqueue can pick it straight back up (the dedupe index excludes
    // status='skipped').
    return skip(resolved.error);
  }

  // Record what this attempt is actually about before any Graph call. A
  // failed managed send used to keep the enqueue-time internal name
  // (`payment_success`) and a null sender_mode, which made Message History
  // conceal that Meta had actually rejected `membership_payment_receipt` on
  // the shared number.
  const { error: attemptStampError } = await supabase
    .from("whatsapp_messages")
    .update({ template_name: resolved.metaTemplateName, sender_mode: sender.mode })
    .eq("id", row.id);
  if (attemptStampError) {
    console.error("Failed to record WhatsApp attempt metadata", attemptStampError.message);
  }

  try {
    // The receipt mapping was initially handwritten from a WhatsApp Manager
    // preview. Query the WABA that will actually send it so the approved
    // language, parameter format and component counts are authoritative,
    // and (below) confirm the sending phone number actually belongs to that
    // same WABA — both checks happen before spending a credit.
    let liveTemplate: WhatsAppTemplateMetadata | null = null;
    let welcomeHeader: { parameter_name: string; text: string } | undefined;
    let welcomeBody: Record<string, string> | undefined;
    if (row.origin === "auto_welcome") {
      if (!sender.wabaId) {
        throw new MetaGraphError("The sending WhatsApp Business Account is unavailable for template validation.", 132001);
      }
      liveTemplate = await getWhatsAppTemplateMetadata({
        wabaId: sender.wabaId,
        accessToken: sender.accessToken,
        templateName: "gym_member_welcome",
        preferredLanguage: "en",
      });
      const category = String(liveTemplate.category ?? "").toLowerCase();
      if (category !== "utility" || liveTemplate.parameterFormat !== "named") {
        throw new MetaGraphError(
          "gym_member_welcome must be an approved Utility template with named parameters.",
          132018,
        );
      }
      const required = [
        "member_name",
        "gym_name",
        "member_id",
        "plan_name",
        "date_of_joining",
        "expiry_date",
      ];
      const names = getTemplateBodyParameterNames(liveTemplate);
      const header = liveTemplate.components.find(component => component.type?.toUpperCase() === "HEADER");
      const headerNames = [...String(header?.text ?? "").matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(match => match[1]);
      const hasGymHeader = headerNames.length === 1 && headerNames[0] === "gym_name";
      const expectedBody = required.filter(name => !(hasGymHeader && name === "gym_name"));
      const mismatch = (header && header.format?.toUpperCase() !== "TEXT") ||
        (headerNames.length > 0 && !hasGymHeader) ||
        expectedBody.length !== names.length || expectedBody.some(name => !names.includes(name));
      const missingValues = required.some((name) => !resolved.namedValues?.[name]);
      if (mismatch || missingValues) {
        throw new MetaGraphError(
          "The approved gym_member_welcome variables do not match the required welcome-message contract.",
          132018,
        );
      }
      const values = resolved.namedValues!;
      if (hasGymHeader) welcomeHeader = { parameter_name: "gym_name", text: values.gym_name };
      welcomeBody = Object.fromEntries(names.map(name => [name, values[name]]));
    }
    if (resolved.headerImage === "payment_receipt") {
      if (sender.mode !== "managed" || !sender.wabaId) {
        throw new MetaGraphError("The managed WhatsApp WABA ID isn't configured for receipt templates.");
      }
      liveTemplate = await getWhatsAppTemplateMetadata({
        wabaId: sender.wabaId,
        accessToken: sender.accessToken,
        templateName: resolved.metaTemplateName,
        preferredLanguage: resolved.metaLanguage,
      });
      if (!templateHasImageHeader(liveTemplate)) {
        throw new MetaGraphError(
          "The approved membership_payment_receipt template does not have the image header this send requires.",
          132018,
        );
      }

      // The lookup above is scoped to sender.wabaId and just proved the
      // template exists and is approved THERE — it says nothing about
      // whether sender.phoneNumberId (what actually sends the message) is a
      // number registered under that same WABA. Templates are approved per
      // WABA but a phone number can only send templates belonging to its
      // OWN WABA, so a mismatched pair of env vars
      // (WHATSAPP_MANAGED_WABA_ID / WHATSAPP_MANAGED_PHONE_NUMBER_ID) would
      // otherwise sail through the check above and still fail at the actual
      // send with a bare "template doesn't exist" from Meta — correct from
      // the phone number's own WABA's point of view, but confusing without
      // this context. Best-effort only: if this diagnostic call itself
      // fails (a permission this token doesn't have, a transient Graph
      // error), swallow it and let the real send attempt proceed and fail
      // on its own terms rather than blocking a send on a broken diagnostic.
      try {
        const wabaPhoneNumberIds = await getWabaPhoneNumberIds(sender.wabaId, sender.accessToken);
        if (wabaPhoneNumberIds.length > 0 && !wabaPhoneNumberIds.includes(sender.phoneNumberId)) {
          // Synthetic code, never one Meta itself sends: identifies this as
          // OUR OWN diagnosis (so the inner catch below can recognize and
          // rethrow it without accidentally swallowing it as "the diagnostic
          // call failed"), and keeps describeMetaError's switch statement
          // from overwriting this specific, actionable message with its
          // generic 132001 wording — while still classifying as a permanent
          // (non-retryable) failure via isTransientMetaError, since retrying
          // a misconfigured env var five times over half an hour teaches
          // nothing new.
          throw new MetaGraphError(
            `MyFitDesk's configured WhatsApp sending number isn't registered under the WhatsApp Business Account where "${resolved.metaTemplateName}" is approved — check that WHATSAPP_MANAGED_WABA_ID and WHATSAPP_MANAGED_PHONE_NUMBER_ID reference the same WhatsApp Business Account in Meta Business Manager.`,
            999001,
          );
        }
      } catch (mismatchCheckError) {
        if (mismatchCheckError instanceof MetaGraphError && mismatchCheckError.code === 999001) throw mismatchCheckError;
        console.error(
          "Couldn't verify the managed WhatsApp phone number belongs to the configured WABA (continuing anyway)",
          mismatchCheckError instanceof Error ? mismatchCheckError.message : mismatchCheckError,
        );
      }
    }

    if (resolved.headerDocument === "inventory_invoice") {
      if (sender.mode !== "managed" || !sender.wabaId) {
        throw new MetaGraphError("The managed WhatsApp WABA ID isn't configured for invoice templates.");
      }
      liveTemplate = await getWhatsAppTemplateMetadata({
        wabaId: sender.wabaId,
        accessToken: sender.accessToken,
        templateName: resolved.metaTemplateName,
        preferredLanguage: resolved.metaLanguage,
      });
      if (!templateHasDocumentHeader(liveTemplate)) {
        throw new MetaGraphError(
          "The approved inventory_purchase_receipt template does not have the PDF header this send requires.",
          132018,
        );
      }
    }

    // Transient retries reuse the outstanding debit. A manual retry after a
    // terminal failure/refund creates a new debit. Always ask the database,
    // rather than inferring whether payment exists from the attempt count.
    const credit = await consumeWhatsAppCredits(supabase, row.organization_id, row.id, resolved.category);
    if (!credit.ok && credit.automationDisabled) return skip(credit.error, false, "AUTOMATION_DISABLED");
    if (!credit.ok) return credit.insufficientCredits ? skip(credit.error, true) : fail(credit.error);

    // The one template with an IMAGE header: build the receipt card and
    // upload it to Meta first, then send with both the resulting media id
    // (header) and the fuller variable set the approved template needs
    // (body) — this replaces whatever positional `variables` the row was
    // originally enqueued with (see auto-notifications.ts, which only
    // knows name/amount/gym at enqueue time; the rest is looked up fresh
    // here, same "resolved fresh at dispatch, not trusted from enqueue
    // time" reasoning the sender itself already follows above).
    let namedValues = resolved.namedValues;
    let positionalValues = resolved.positionalValues;
    let parameterFormat = resolved.parameterFormat;
    const languageCode = liveTemplate?.language ?? resolved.metaLanguage;
    let headerImageId: string | undefined;
    if (resolved.headerImage === "payment_receipt") {
      if (!row.payment_id) return fail("This receipt message has no payment to build a receipt from.");
      const { data: org } = await supabase.from("organizations").select("name").eq("id", row.organization_id).maybeSingle();
      const built = await buildPaymentReceiptSend(supabase, {
        organizationId: row.organization_id,
        gymName: org?.name ?? "MyFitDesk",
        paymentId: row.payment_id,
        phoneNumberId: sender.phoneNumberId,
        accessToken: sender.accessToken,
      });
      if (!built) return fail("Couldn't find the payment this receipt is for.");
      namedValues = built.namedVariables;
      headerImageId = built.mediaId;

      if (liveTemplate?.parameterFormat === "named") {
        const expectedNames = getTemplateBodyParameterNames(liveTemplate);
        const missing = expectedNames.filter((name) => !(name in built.namedVariables));
        if (missing.length > 0) {
          throw new MetaGraphError(`The approved receipt template requires unsupported variables: ${missing.join(", ")}.`, 132018);
        }
        // Extra values are intentionally dropped. Meta error 132000 is a
        // component count mismatch, so only parameters present in the live
        // approved BODY are allowed into the send request.
        namedValues = Object.fromEntries(expectedNames.map((name) => [name, built.namedVariables[name]]));
        positionalValues = null;
        parameterFormat = "named";
      } else if (liveTemplate) {
        const expectedCount = getTemplateBodyParameterCount(liveTemplate);
        const configuredOrder = findManagedMappingForInternalKey(templateKey as WhatsAppTemplateKey)?.namedParameters ?? [];
        if (configuredOrder.length < expectedCount) {
          throw new MetaGraphError(
            `The approved receipt template expects ${expectedCount} body variables, but only ${configuredOrder.length} are configured.`,
            132000,
          );
        }
        positionalValues = configuredOrder.slice(0, expectedCount).map((name) => built.namedVariables[name] ?? "—");
        namedValues = null;
        parameterFormat = "positional";
      }
    }

    let headerDocument: { id: string; filename: string } | undefined;
    if (resolved.headerDocument === "inventory_invoice") {
      if (!row.invoice_id) return fail("This invoice message has no invoice to send.");
      const built = await buildInventoryInvoiceSend(supabase, {
        organizationId: row.organization_id,
        invoiceId: row.invoice_id,
        phoneNumberId: sender.phoneNumberId,
        accessToken: sender.accessToken,
      });
      if (!built) return fail("Couldn't find the invoice this message is for.");
      headerDocument = { id: built.mediaId, filename: built.filename };
      namedValues = built.namedVariables;

      if (liveTemplate?.parameterFormat === "named") {
        const expectedNames = getTemplateBodyParameterNames(liveTemplate);
        const missing = expectedNames.filter((name) => !(name in built.namedVariables));
        if (missing.length > 0) {
          throw new MetaGraphError(`The approved invoice template requires unsupported variables: ${missing.join(", ")}.`, 132018);
        }
        // Only the live BODY's own parameters go out; a count mismatch is Meta error 132000.
        namedValues = Object.fromEntries(expectedNames.map((name) => [name, built.namedVariables[name]]));
        positionalValues = null;
        parameterFormat = "named";
      } else if (liveTemplate) {
        const expectedCount = getTemplateBodyParameterCount(liveTemplate);
        const configuredOrder = findManagedMappingForInternalKey(templateKey as WhatsAppTemplateKey)?.namedParameters ?? [];
        if (configuredOrder.length < expectedCount) {
          throw new MetaGraphError(
            `The approved invoice template expects ${expectedCount} body variables, but only ${configuredOrder.length} are configured.`,
            132000,
          );
        }
        positionalValues = configuredOrder.slice(0, expectedCount).map((name) => built.namedVariables[name] ?? "—");
        namedValues = null;
        parameterFormat = "positional";
      }
    }

    const contentTemplate = liveTemplate ?? await readContentTemplate(sender, resolved.metaTemplateName, languageCode);
    if (contentTemplate || row.bulk_run_id || row.payload?.messageContent) {
      await saveDispatchContent(supabase, row, withMessageContent(
        row.payload, contentTemplate, parameterFormat === "named" && namedValues ? namedValues : positionalValues ?? [],
        { imageId: headerImageId, document: headerDocument },
      ));
    }
    const result =
      parameterFormat === "named" && namedValues
        ? await sendNamedTemplateMessage({
            phoneNumberId: sender.phoneNumberId,
            accessToken: sender.accessToken,
            to: row.phone_number_e164,
            templateName: resolved.metaTemplateName,
            languageCode,
            namedParameters: welcomeBody ?? namedValues,
            headerText: welcomeHeader,
            headerImageId,
            headerDocument,
            bizOpaqueCallbackData: row.id,
          })
        : await sendTemplateMessage({
            phoneNumberId: sender.phoneNumberId,
            accessToken: sender.accessToken,
            to: row.phone_number_e164,
            templateName: resolved.metaTemplateName,
            languageCode,
            bodyParameters: positionalValues ?? [],
            headerImageId,
            headerDocument,
            bizOpaqueCallbackData: row.id,
          });

    const rate = await getWhatsAppCreditRate(supabase, resolved.category);
    await recordAcceptedSend({
      metaMessageId: result.metaMessageId,
      creditsUsed: rate,
      category: resolved.category,
      // Reflects what was ACTUALLY sent, which can differ from what was
      // recorded at enqueue time if sender mode changed in between.
      templateName: resolved.metaTemplateName,
      senderMode: sender.mode,
    });

    await finishBulkRecipient("sent", null, result.metaMessageId);

    return { outcome: "sent", messageId: result.metaMessageId };
  } catch (err) {
    if (err instanceof MessageAlreadySettled) return { outcome: "skipped", error: err.message, insufficientCredits: false };
    const code = err instanceof MetaGraphError ? err.code : undefined;
    const message = err instanceof MetaGraphError ? describeMetaError(code, err.message) : "Couldn't send this WhatsApp message.";
    const codeStr = code !== undefined ? String(code) : null;

    if (err instanceof MetaGraphError) {
      console.error("WhatsApp Graph request failed", {
        code: err.code ?? null,
        details: err.details ?? null,
        templateName: resolved.metaTemplateName,
        language: resolved.metaLanguage,
        senderMode: sender.mode,
      });
    }

    if (attemptNumber < row.max_attempts && isTransientMetaError(code)) {
      // No Meta error code means the request failed ambiguously: it may have
      // been accepted while its response was lost. The row id in opaque
      // callback data lets the signed webhook settle that attempt; wait long
      // enough for it before allowing another external send.
      return retry(message, codeStr, code === undefined ? 5 * 60 * 1000 : computeBackoffMs(attemptNumber));
    }
    return fail(message, codeStr);
  }
}

export type DrainQueueSummary = {
  claimed: number;
  sent: number;
  retrying: number;
  failed: number;
  skipped: number;
  rateLimited: number;
  batches: number;
};

/**
 * Processes the queue in bounded batches until either it's empty or the
 * caller's limits are hit — never one giant sequential loop over every
 * queued row in a single unbounded pass (spec requirement 5: "do not assume
 * N messages means N simultaneous requests", and "do not try to send
 * thousands of messages sequentially inside one long-running request").
 * `maxBatches` is the hard stop that keeps one cron invocation's total work
 * — and therefore its running time — bounded regardless of backlog size;
 * anything left over stays 'queued' for the next invocation (this endpoint
 * can be re-triggered directly, see src/app/api/cron/whatsapp-queue).
 */
export async function drainWhatsAppQueue(
  supabase: Client,
  options: { batchSize: number; maxBatches: number; maxDurationMs?: number },
): Promise<DrainQueueSummary> {
  const summary: DrainQueueSummary = { claimed: 0, sent: 0, retrying: 0, failed: 0, skipped: 0, rateLimited: 0, batches: 0 };
  const started = performance.now();
  const outOfTime = () => options.maxDurationMs !== undefined && performance.now() - started >= options.maxDurationMs;
  // An org that has just run out of credits would otherwise have every one of
  // its remaining rows claimed, round-tripped to the credit function and
  // skipped, one at a time. The first refusal is enough to know the rest of
  // this run is pointless for that tenant. Per-org, never global: one gym
  // exhausting its balance must not stop another gym's messages (spec 13).
  const creditExhausted = new Set<string>();

  for (let i = 0; i < options.maxBatches; i += 1) {
    if (outOfTime()) break;
    const batch = await claimWhatsAppQueueBatch(supabase, options.batchSize);
    if (batch.length === 0) break;
    summary.batches += 1;
    summary.claimed += batch.length;

    let rateLimitedInBatch = 0;
    let creditBlockedInBatch = 0;
    for (const [index, row] of batch.entries()) {
      if (outOfTime()) {
        // Release only the unattempted remainder. Never wait for the stale
        // send lease to recover work this worker knows it did not start.
        const { error } = await supabase.from("whatsapp_messages").update({
          status: "queued", locked_at: null,
          next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
        }).in("id", batch.slice(index).map((entry) => entry.id)).eq("status", "processing");
        if (error) throw new Error(`Couldn't release unattempted queue rows: ${error.message}`);
        break;
      }
      if (row.origin !== "owner_notification" && creditExhausted.has(row.organization_id)) {
        // Put it back exactly as it was — not skipped, not attempted, so the
        // next run (after a credit purchase, say) picks it up untouched.
        await supabase.from("whatsapp_messages").update({
          status: "queued", locked_at: null,
          next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
        }).eq("id", row.id);
        creditBlockedInBatch += 1;
        continue;
      }
      const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
      if (outcome.outcome === "sent") summary.sent += 1;
      else if (outcome.outcome === "retrying") summary.retrying += 1;
      else if (outcome.outcome === "skipped") {
        summary.skipped += 1;
        if (outcome.insufficientCredits) {
          creditExhausted.add(row.organization_id);
          creditBlockedInBatch += 1;
        }
      } else if (outcome.outcome === "rate_limited") {
        summary.rateLimited += 1;
        rateLimitedInBatch += 1;
      } else summary.failed += 1;
    }

    // A batch that hit the rate limit on every row means this org's send
    // budget for the current window is exhausted — further batches would
    // just spin without making progress, so stop rather than burn the
    // remaining maxBatches for nothing.
    if (rateLimitedInBatch + creditBlockedInBatch === batch.length) break;
  }

  return summary;
}

export type EnqueueReminderInput = {
  organizationId: string;
  memberId: string;
  /** The membership the reminder is about. Part of the dedupe identity since
   * migration 0069: a member can hold concurrent terms in different plan
   * groups (0067), and keyed on member alone two of them expiring on the same
   * day would collide and only one would ever be sent. */
  subscriptionId: string;
  phoneNumberE164: string;
  category?: WhatsAppMessageCategory;
  /** The membership's expiry date — the thing the reminder is about, not the
   * day it goes out. This is what makes a renewal reset the cycle for free:
   * the renewed term has a different end date, so it gets its own ladder. */
  reminderDueDate: string;
  /** Which rung of the reminder this is. Positive = days BEFORE expiry (the
   * ladder: 3 = "expires in 3 days", 2, then 1). Negative = days AFTER
   * expiry (0073's "membership expired" message). 0 = the expiry day itself
   * (the "expired today" notice). */
  offsetDays: number;
  /** Defaults to the before-expiry ladder's own template. 0073's
   * post-expiry message passes "membership_expired" instead — same queue,
   * same dedupe key shape, just a different template and a negative
   * offsetDays. */
  templateKey?: "membership_expiry" | "membership_expired" | "membership_expired_today";
  variables: string[];
  /** NAMED values for the managed-WABA mapping of this template (see
   * meta-managed-templates.ts), stored alongside `variables` so a dispatch
   * that resolves to MANAGED sender mode has what it needs — only
   * consulted then; an OWN_WABA dispatch uses `variables` exactly as
   * before. Optional: a template with no managed mapping (e.g.
   * `membership_expired`, unmapped as of this pass) simply never uses it. */
  namedVariables?: Record<string, string>;
};

export type EnqueueOutcome = "queued" | "duplicate";

/**
 * Claims the dedupe key for one automated membership reminder (before- or
 * after-expiry) and queues it.
 *
 * The INSERT itself is the claim — there is no read-then-write window to
 * race. The unique index whatsapp_messages_reminder_dedupe_uq (migration
 * 0069) — `(organization_id, subscription_id, template_name,
 * reminder_due_date, reminder_offset_days) where origin='cron_reminder' and
 * status <> 'skipped'` — is the actual guarantee: a second attempt at the
 * same membership/expiry-date/rung hits 23505 and this returns 'duplicate'
 * rather than inserting a second row. That holds for a duplicate cron run,
 * two invocations overlapping mid-deploy, a retry after a timeout, and a
 * re-run of the same calendar day, because none of them can produce a
 * different key. `template_name` is part of that key too, so the ladder's
 * "expires in N days" rows and 0073's "expired" row for the same membership
 * and expiry date can never collide with each other.
 */
export async function enqueueWhatsAppReminder(
  supabase: Client,
  input: EnqueueReminderInput,
): Promise<EnqueueOutcome | { error: string }> {
  const templateKey = input.templateKey ?? "membership_expiry";
  const templateDef = WHATSAPP_TEMPLATES[templateKey];
  const { error } = await supabase.from("whatsapp_messages").insert({
    organization_id: input.organizationId,
    member_id: input.memberId,
    subscription_id: input.subscriptionId,
    phone_number_e164: input.phoneNumberE164,
    // Best-guess default for the admin table before dispatch ever runs —
    // dispatch overwrites this with whichever real name it actually sent
    // once it resolves the sender fresh (see dispatchQueuedWhatsAppMessage).
    template_name: templateDef.name,
    template_key: templateKey,
    message_type: "template",
    status: "queued",
    category: input.category ?? templateDef.category,
    origin: "cron_reminder",
    reminder_due_date: input.reminderDueDate,
    reminder_offset_days: input.offsetDays,
    payload: { variables: input.variables, namedVariables: input.namedVariables ?? undefined },
    max_attempts: 5,
  });

  if (!error) return "queued";
  if (error.code === "23505") return "duplicate";
  return { error: error.message };
}

export type EnqueueReceiptInput = {
  organizationId: string;
  memberId: string;
  paymentId: string;
  phoneNumberE164: string;
  variables: string[];
};

/**
 * Claims the dedupe key for one automatic payment receipt and queues it.
 *
 * Same mechanism as the reminder above, keyed on the payment instead:
 * `(organization_id, payment_id) where origin='auto_receipt'`. That is the
 * whole "a member is never sent the same receipt twice" guarantee, and it
 * has to be a database constraint rather than a check in code because the
 * callers genuinely can fire concurrently — Razorpay sends both
 * `payment.captured` and `order.paid` for one transaction, and the webhook
 * and the in-app verify action both settle through the same path.
 */
export type EnqueueReceiptOutcome =
  | { outcome: "queued"; messageId: string }
  | { outcome: "duplicate" }
  | { outcome: "error"; error: string };

export async function enqueueAutoReceipt(
  supabase: Client,
  input: EnqueueReceiptInput,
): Promise<EnqueueReceiptOutcome> {
  const templateDef = WHATSAPP_TEMPLATES.payment_success;
  const { data, error } = await supabase
    .from("whatsapp_messages")
    .insert({
      organization_id: input.organizationId,
      member_id: input.memberId,
      payment_id: input.paymentId,
      phone_number_e164: input.phoneNumberE164,
      template_name: templateDef.name,
      template_key: "payment_success",
      message_type: "template",
      // Inserted already claimed, not 'queued'. The caller dispatches this
      // row inline on the same request; a queue cron running at that exact
      // moment would otherwise be free to claim it too and send it twice.
      // If the caller then dies mid-send, locked_at ages out and
      // claim_whatsapp_queue_batch's stale-lock sweep recovers it. The
      // worker uses a two-minute lease: safely longer than bounded Graph
      // requests, without turning an invocation failure into a 16-minute
      // member-facing delay.
      status: "processing",
      locked_at: new Date().toISOString(),
      category: templateDef.category,
      origin: "auto_receipt",
      payload: { variables: input.variables },
      max_attempts: 5,
    })
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") return { outcome: "duplicate" };
    return { outcome: "error", error: error.message };
  }
  if (!data?.id) return { outcome: "error", error: "The receipt message row wasn't created." };
  return { outcome: "queued", messageId: data.id };
}

export type EnqueueInvoiceInput = {
  organizationId: string;
  /** The member the invoice was sold to, when there is one — lets dispatch
   * re-check opt-out and archived status. Null for a walk-in. */
  memberId: string | null;
  invoiceId: string;
  phoneNumberE164: string;
  variables: string[];
};

export type EnqueueInvoiceOutcome =
  | { outcome: "queued"; messageId: string }
  | { outcome: "duplicate" }
  | { outcome: "error"; error: string };

/**
 * Claims the dedupe key for one automatic invoice message and queues it —
 * `(organization_id, invoice_id) where origin='auto_invoice'` (migration 0111),
 * the same database-level guarantee the payment receipt has per payment. The
 * row is inserted already claimed ('processing') because the caller dispatches
 * it inline; see enqueueAutoReceipt for why.
 */
export async function enqueueAutoInvoice(
  supabase: Client,
  input: EnqueueInvoiceInput,
): Promise<EnqueueInvoiceOutcome> {
  const templateDef = WHATSAPP_TEMPLATES.inventory_invoice;
  const { data, error } = await supabase
    .from("whatsapp_messages")
    .insert({
      organization_id: input.organizationId,
      member_id: input.memberId,
      invoice_id: input.invoiceId,
      phone_number_e164: input.phoneNumberE164,
      template_name: templateDef.name,
      template_key: "inventory_invoice",
      message_type: "template",
      status: "processing",
      locked_at: new Date().toISOString(),
      category: templateDef.category,
      origin: "auto_invoice",
      payload: { variables: input.variables },
      max_attempts: 5,
    })
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") return { outcome: "duplicate" };
    return { outcome: "error", error: error.message };
  }
  if (!data?.id) return { outcome: "error", error: "The invoice message row wasn't created." };
  return { outcome: "queued", messageId: data.id };
}
