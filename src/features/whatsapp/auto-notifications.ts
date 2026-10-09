import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { getWhatsAppCreditRate, getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import {
  dispatchQueuedWhatsAppMessage,
  enqueueAutoInvoice,
  enqueueAutoReceipt,
  type QueuedMessageRow,
} from "@/features/whatsapp/queue";
import { getInvoiceAutomationEnabled } from "@/features/whatsapp/queries";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";

/**
 * "Is this gym set up to have MyFitDesk send WhatsApp on its behalf, without
 * anyone clicking anything?" — the single answer every automatic WhatsApp
 * path asks, so the expiry-reminder cron, the automatic payment receipt and
 * the Receipt sheet's own "should the manual Share button even be here"
 * decision can never disagree about it.
 *
 * Three conditions, all required (spec sections 2 and 3):
 *   1. the WhatsApp integration is connected,
 *   2. the gym has turned Auto Notifications on (migration 0069's
 *      whatsapp_integrations.auto_notifications_enabled),
 *   3. there is at least one message's worth of credit left.
 *
 * The UI uses this only to decide what to *show*. It is never the gate: the
 * send path calls it again server-side, and `consume_whatsapp_credits` is
 * what actually enforces the balance atomically. Frontend visibility is not
 * a business rule here, which is exactly what the spec asks for.
 *
 * Degrades CLOSED, unlike billing access. The failure being avoided is
 * "message a member without the gym having asked for it, and bill them a
 * credit for it" — so an unapplied migration, an unreachable table or any
 * unexpected error resolves to "not enabled", never to "send anyway". The
 * visible consequence is the manual Share receipt button staying put, which
 * is the pre-0069 behaviour and harms nothing.
 */
export type AutoNotificationState =
  | {
      enabled: true;
      creditBalance: number;
      expiryRemindersEnabled: boolean;
      reminderDays: number;
      /** The receipt sub-switch (whatsapp_integrations.receipt_enabled). The
       * master being on is necessary but no longer sufficient for an automatic
       * receipt — see sendAutoPaymentReceipt and the Share-button gate. */
      receiptsEnabled: boolean;
    }
  | { enabled: false; reason: AutoNotificationBlockedReason };

export type AutoNotificationBlockedReason =
  /** No connected WhatsApp Business number for this gym. */
  | "not_connected"
  /** Connected, but the gym has not switched Auto Notifications on. */
  | "disabled"
  /** Switched on, but the balance can't cover even one message. */
  | "no_credits"
  /** The feature isn't available on this deployment (migration not applied,
   * or the read failed) — treated as off rather than assumed on. */
  | "unavailable";

export async function resolveAutoNotificationState(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<AutoNotificationState> {
  // MyFitDesk's managed sender counts as "connected" for this purpose too —
  // a gym that never completed Embedded Signup can still turn Auto
  // Notifications on once it has configured reminder settings (see
  // updateWhatsAppReminderSettings's upsert). Reusing resolveWhatsAppSender
  // is what keeps this decision identical to what the actual send path will
  // do — this function is presentation only, per its own doc comment above.
  const sender = await resolveWhatsAppSender(supabase, organizationId);
  if (sender.mode === "none") return { enabled: false, reason: "not_connected" };

  let { data: integration, error } = await supabase
    .from("whatsapp_integrations")
    .select("auto_notifications_enabled, expiry_reminder_enabled, expiry_reminder_days, receipt_enabled")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error && isMissingColumnError(error)) {
    // receipt_enabled arrived after the other three: a deployment that hasn't
    // applied that migration keeps the old behaviour (receipts follow the
    // master switch) instead of resolving to "unavailable" and silently
    // switching off reminders that were working.
    const legacy = await supabase
      .from("whatsapp_integrations")
      .select("auto_notifications_enabled, expiry_reminder_enabled, expiry_reminder_days")
      .eq("organization_id", organizationId)
      .maybeSingle();
    error = legacy.error;
    integration = legacy.data ? { ...legacy.data, receipt_enabled: true } : null;
  }

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return { enabled: false, reason: "unavailable" };
    return { enabled: false, reason: "unavailable" };
  }
  // A sender resolved (own WABA or managed) but this org has never saved
  // reminder settings at all — nothing to read, so default to "disabled"
  // rather than assuming on.
  if (!integration || !integration.auto_notifications_enabled) return { enabled: false, reason: "disabled" };

  // "> 0" is not the right test: a marketing message costs 3, so a balance of
  // 1 is zero deliverable messages for it. Compare against the real rate.
  const [{ balance }, rate] = await Promise.all([
    getWhatsAppCreditSummary(supabase, organizationId),
    getWhatsAppCreditRate(supabase, "utility"),
  ]);
  if (balance < rate) return { enabled: false, reason: "no_credits" };

  return {
    enabled: true,
    creditBalance: balance,
    expiryRemindersEnabled: integration.expiry_reminder_enabled,
    reminderDays: integration.expiry_reminder_days,
    receiptsEnabled: integration.receipt_enabled ?? true,
  };
}

export type AutoReceiptOutcome =
  | { outcome: "sent"; messageId: string }
  | { outcome: "queued" }
  | { outcome: "duplicate" }
  | { outcome: "skipped"; reason: AutoReceiptSkipReason }
  | { outcome: "failed"; error: string };

export type AutoReceiptSkipReason =
  | AutoNotificationBlockedReason
  /** Automatic WhatsApp is on, but the gym has switched receipts off. */
  | "receipts_off"
  /** The payment isn't in a state that has a receipt to send. */
  | "not_succeeded"
  | "payment_not_found"
  | "member_not_found"
  /** Deleted/archived members are never messaged. */
  | "member_inactive"
  | "no_phone";

/**
 * Sends the WhatsApp payment receipt for one succeeded payment, if this gym
 * has automatic WhatsApp switched on and can pay for it.
 *
 * Mirrors sendPaymentReceiptEmail exactly in shape and in contract: a plain
 * module (not a "use server" action) because a webhook Route Handler outside
 * src/features/** calls it too, it takes whichever Supabase client the caller
 * already holds, and — most importantly — **it never throws**. Every caller
 * schedules it with `after()` from a payment path that has already committed.
 * A WhatsApp failure must never roll back, retry or otherwise disturb a
 * payment that genuinely succeeded (spec edge case 5), so every failure here
 * becomes a returned outcome and a recorded row, not an exception.
 *
 * Idempotency is the unique index on (organization_id, payment_id) where
 * origin='auto_receipt', not a check in this function — see enqueueAutoReceipt.
 * That is what makes it safe for recordPayment, confirmPayment, the gateway
 * webhook, a Razorpay double event and a post-deploy retry to all call it for
 * the same payment.
 *
 * The managed `membership_payment_receipt` template receives a server-rendered
 * receipt card through its approved image header. The member also keeps the
 * existing email and Share-sheet receipt paths.
 */
export async function sendAutoPaymentReceipt(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; paymentId: string },
): Promise<AutoReceiptOutcome> {
  let claimedMessageId: string | null = null;
  try {
    const state = await resolveAutoNotificationState(supabase, params.organizationId);
    if (!state.enabled) return { outcome: "skipped", reason: state.reason };
    if (!state.receiptsEnabled) return { outcome: "skipped", reason: "receipts_off" };

    const { data: payment } = await supabase
      .from("payments")
      .select("member_id, amount_minor, currency, status")
      .eq("organization_id", params.organizationId)
      .eq("id", params.paymentId)
      .maybeSingle();
    if (!payment) return { outcome: "skipped", reason: "payment_not_found" };

    // Re-read rather than trust the caller: a refund or rejection between the
    // payment path scheduling this and `after()` running it must not produce a
    // "thanks for your payment" message for money that is no longer held.
    if (payment.status !== "succeeded") return { outcome: "skipped", reason: "not_succeeded" };

    const { data: member } = await supabase
      .from("members")
      .select("first_name, last_name, phone_e164, deleted_at, status")
      .eq("organization_id", params.organizationId)
      .eq("id", payment.member_id)
      .maybeSingle();
    if (!member) return { outcome: "skipped", reason: "member_not_found" };
    if (member.deleted_at || member.status !== "active") return { outcome: "skipped", reason: "member_inactive" };
    if (!member.phone_e164) return { outcome: "skipped", reason: "no_phone" };

    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ") || "there";

    const enqueued = await enqueueAutoReceipt(supabase, {
      organizationId: params.organizationId,
      memberId: payment.member_id,
      paymentId: params.paymentId,
      phoneNumberE164: member.phone_e164,
      variables: [memberName, formatMinor(payment.amount_minor, payment.currency), params.gymName],
    });

    if (enqueued.outcome === "duplicate") return { outcome: "duplicate" };
    if (enqueued.outcome === "error") return { outcome: "failed", error: enqueued.error };
    claimedMessageId = enqueued.messageId;

    // Dispatch inline so a receipt arrives while the member is still standing
    // at the desk, rather than whenever the queue cron next runs. The row is
    // already persisted and already claimed, so if this request dies here the
    // stale-lock sweep recovers it — the send is never lost, only delayed.
    const row: QueuedMessageRow = {
      id: enqueued.messageId,
      organization_id: params.organizationId,
      member_id: payment.member_id,
      payment_id: params.paymentId,
      phone_number_e164: member.phone_e164,
      template_name: "payment_success",
      template_key: "payment_success",
      category: "utility",
      attempts: 0,
      max_attempts: 5,
      payload: { variables: [memberName, formatMinor(payment.amount_minor, payment.currency), params.gymName] },
    };
    // A receipt is time-sensitive: dispatch it once inline while the member
    // is still at the desk. A transient failure is handed to the durable
    // queue instead of being retried inside this request. The failure may be
    // ambiguous (Meta accepted the message but our response was lost), and
    // an immediate retry in that case is exactly how one receipt becomes two.
    // dispatchQueuedWhatsAppMessage includes this row id in Meta's signed
    // callback data, so the webhook can reconcile an accepted first attempt
    // before the queue considers another send.
    const dispatched = await dispatchQueuedWhatsAppMessage(supabase, row);

    if (dispatched.outcome === "sent") return { outcome: "sent", messageId: dispatched.messageId };
    if (dispatched.outcome === "skipped") return { outcome: "skipped", reason: "no_credits" };
    // "retrying" and "rate_limited" both leave the row queued with the queue
    // cron as the backstop, so from the caller's point of view it is pending.
    if (dispatched.outcome === "failed") return { outcome: "failed", error: dispatched.error };
    return { outcome: "queued" };
  } catch (err) {
    // Never let a WhatsApp problem escape into a payment path. If the row
    // was already claimed for this inline attempt, release it immediately
    // so the per-minute worker can retry it on its very next tick. Without
    // this, an unexpected preflight exception left the row in `processing`
    // until stale-lock recovery, which used to account for the observed
    // ~16-minute receipt delay.
    const error = err instanceof Error ? err.message : "Couldn't send the WhatsApp receipt.";
    if (claimedMessageId) {
      const { error: releaseError } = await supabase
        .from("whatsapp_messages")
        .update({
          status: "queued",
          locked_at: null,
          next_attempt_at: new Date().toISOString(),
          error_message: error,
        })
        .eq("id", claimedMessageId)
        .eq("status", "processing");
      if (releaseError) {
        console.error("Couldn't release an interrupted WhatsApp receipt for retry", releaseError.message);
      } else {
        return { outcome: "queued" };
      }
    }
    return { outcome: "failed", error };
  }
}

export type AutoInvoiceOutcome =
  | { outcome: "sent"; messageId: string }
  | { outcome: "queued" }
  | { outcome: "duplicate" }
  | { outcome: "skipped"; reason: AutoInvoiceSkipReason }
  | { outcome: "failed"; error: string };

export type AutoInvoiceSkipReason =
  | AutoNotificationBlockedReason
  /** Automatic WhatsApp is on, but the gym has switched invoices off. */
  | "invoices_off"
  | "invoice_not_found"
  /** The sale recorded no number to send it to — the normal case for a walk-in who didn't give one. */
  | "no_phone";

/**
 * Sends the product-sale invoice (the PDF) to the customer on WhatsApp, if
 * this gym has automatic WhatsApp on, has invoices switched on, can pay for it
 * and the sale recorded a phone number.
 *
 * The invoice twin of sendAutoPaymentReceipt, with the same contract: a plain
 * module that takes whichever client the caller holds, **never throws** (it is
 * scheduled with `after()` from a sale that has already committed — a WhatsApp
 * problem must never touch the sale), and is idempotent through the database
 * (the unique index on (organization_id, invoice_id) where origin =
 * 'auto_invoice'), not through a check here. The message goes out through the
 * approved `inventory_purchase_receipt` template with the invoice PDF as its
 * header; the PDF is rendered at dispatch (see invoice-whatsapp.ts).
 */
export async function sendAutoInvoice(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; invoiceId: string },
): Promise<AutoInvoiceOutcome> {
  let claimedMessageId: string | null = null;
  try {
    const state = await resolveAutoNotificationState(supabase, params.organizationId);
    if (!state.enabled) return { outcome: "skipped", reason: state.reason };
    if (!(await getInvoiceAutomationEnabled(supabase, params.organizationId))) {
      return { outcome: "skipped", reason: "invoices_off" };
    }

    const { data: invoice } = await supabase
      .from("inventory_invoices")
      .select("member_id, customer_phone, invoice_number")
      .eq("organization_id", params.organizationId)
      .eq("id", params.invoiceId)
      .maybeSingle();
    if (!invoice) return { outcome: "skipped", reason: "invoice_not_found" };
    if (!invoice.customer_phone) return { outcome: "skipped", reason: "no_phone" };

    const variables = [invoice.invoice_number, params.gymName];
    const enqueued = await enqueueAutoInvoice(supabase, {
      organizationId: params.organizationId,
      memberId: invoice.member_id,
      invoiceId: params.invoiceId,
      phoneNumberE164: invoice.customer_phone,
      variables,
    });
    if (enqueued.outcome === "duplicate") return { outcome: "duplicate" };
    if (enqueued.outcome === "error") return { outcome: "failed", error: enqueued.error };
    claimedMessageId = enqueued.messageId;

    // Dispatched once inline so the invoice arrives while the customer is still
    // at the desk; a transient failure is left to the durable queue rather than
    // retried here (an ambiguous failure retried immediately is how one invoice
    // becomes two — the row id in Meta's callback data lets the webhook settle it).
    const templateDef = WHATSAPP_TEMPLATES.inventory_invoice;
    const row: QueuedMessageRow = {
      id: enqueued.messageId,
      organization_id: params.organizationId,
      member_id: invoice.member_id,
      invoice_id: params.invoiceId,
      phone_number_e164: invoice.customer_phone,
      template_name: templateDef.name,
      template_key: "inventory_invoice",
      category: templateDef.category,
      origin: "auto_invoice",
      attempts: 0,
      max_attempts: 5,
      payload: { variables },
    };
    const dispatched = await dispatchQueuedWhatsAppMessage(supabase, row);
    if (dispatched.outcome === "sent") return { outcome: "sent", messageId: dispatched.messageId };
    if (dispatched.outcome === "skipped") return { outcome: "skipped", reason: "no_credits" };
    if (dispatched.outcome === "failed") return { outcome: "failed", error: dispatched.error };
    return { outcome: "queued" };
  } catch (err) {
    const error = err instanceof Error ? err.message : "Couldn't send the WhatsApp invoice.";
    if (claimedMessageId) {
      const { error: releaseError } = await supabase
        .from("whatsapp_messages")
        .update({ status: "queued", locked_at: null, next_attempt_at: new Date().toISOString(), error_message: error })
        .eq("id", claimedMessageId)
        .eq("status", "processing");
      if (!releaseError) return { outcome: "queued" };
      console.error("Couldn't release an interrupted WhatsApp invoice for retry", releaseError.message);
    }
    return { outcome: "failed", error };
  }
}
