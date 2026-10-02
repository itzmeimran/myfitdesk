import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { GatewayCredentials } from "@/features/payment-gateway/provider";
import { razorpayClient, type RazorpaySubscription, type RazorpayInvoice } from "@/features/payment-gateway/providers/razorpay";
import { SUBSCRIPTION_EVENTS, TERMINAL_RECURRING_STATUSES } from "./autopay-policy";
import type { BillingOperation } from "./autopay-schema";
import { schedulePlatformReceipt } from "./settle-platform-payment";

type Client = SupabaseClient<Database>;
export function unixIso(value: number | null | undefined): string | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? new Date(value * 1000).toISOString() : null;
}
function assertBinding(op: BillingOperation, subscription: RazorpaySubscription, environment: string) {
  if (op.environment !== environment || subscription.plan_id !== op.provider_plan_id ||
    subscription.notes?.fitdesk_billing_operation_id !== op.id ||
    subscription.notes?.fitdesk_organization_id !== op.organization_id ||
    subscription.notes?.environment !== environment ||
    (op.provider_subscription_id && op.provider_subscription_id !== subscription.id) ||
    new Date(unixIso(subscription.start_at) ?? "").getTime() !== new Date(op.start_at).getTime()) {
    throw new Error("Recurring subscription binding does not match this environment/organization.");
  }
}
export async function syncRecurringSubscription(client: Client, credentials: GatewayCredentials, environment: string,
  op: BillingOperation, options: { subscription?: RazorpaySubscription; cancelAtEnd?: boolean; reconcile?: boolean; failureAt?: string | null; failureCode?: string | null } = {}) {
  const observedAt = new Date().toISOString();
  const snapshot = await razorpayClient.fetchSubscription(credentials, options.subscription?.id ?? op.provider_subscription_id!);
  assertBinding(op, snapshot, environment);
  const { error } = await client.rpc("sync_platform_autopay", {
    p_operation: op.id, p_subscription: snapshot.id, p_status: snapshot.status, p_observed_at: observedAt,
    p_next_at: unixIso(snapshot.charge_at), p_method: safeMethod(snapshot.payment_method),
    p_cancel_at_end: options.cancelAtEnd ?? false, p_failed_at: options.failureAt ?? null,
    p_failure_code: options.failureCode ?? null,
  });
  if (error) throw new Error(error.message);
  const linked = { ...op, provider_subscription_id: snapshot.id };
  // Terminal remote state alone is not a manual-payment barrier. Reconcile all
  // invoices and refuse recovery while a payable invoice could still capture.
  if (options.reconcile || TERMINAL_RECURRING_STATUSES.has(snapshot.status)) {
    let pendingInvoice = false;
    let complete = false;
    for (let skip = 0; skip < 1000; skip += 100) {
      const page = await razorpayClient.listSubscriptionInvoices(credentials, snapshot.id, skip);
      for (const invoice of page.items) {
        if (invoice.subscription_id !== snapshot.id) throw new Error("Invoice belongs to another subscription.");
        if (invoice.status === "paid" && invoice.payment_id) await settleRecurringInvoice(client, credentials, linked, invoice);
        if (["issued", "partially_paid"].includes(invoice.status) && invoice.amount_due > 0) pendingInvoice = true;
      }
      if (page.items.length < 100) { complete = true; break; }
    }
    if (!complete) throw new Error("Invoice reconciliation requires support; manual checkout remains blocked.");
    if (TERMINAL_RECURRING_STATUSES.has(snapshot.status) && !pendingInvoice) {
      const { error: finishError } = await client.rpc("sync_platform_autopay", {
        p_operation: op.id, p_subscription: snapshot.id, p_status: snapshot.status,
        p_observed_at: observedAt, p_next_at: null, p_reconciled: true,
      });
      if (finishError) throw new Error(finishError.message);
    }
    if (pendingInvoice && options.reconcile) throw new Error("AutoPay has an unresolved Razorpay invoice. Contact support before making a manual payment.");
  }
  return snapshot;
}
function safeMethod(value: unknown): string | null {
  return typeof value === "string" && ["upi", "card", "emandate", "netbanking"].includes(value) ? value : null;
}
export async function settleRecurringInvoice(client: Client, credentials: GatewayCredentials, op: BillingOperation, invoice: RazorpayInvoice) {
  // Mandate authentication invoices have no purchased billing period. No receipt,
  // financial record or entitlement is issued for an authentication transaction.
  if (!invoice.billing_start || !invoice.billing_end) return;
  if (!op.provider_subscription_id || invoice.subscription_id !== op.provider_subscription_id || invoice.status !== "paid" || !invoice.payment_id) {
    throw new Error("Recurring invoice is not a verified subscription charge.");
  }
  const payment = await razorpayClient.fetchPayment(credentials, invoice.payment_id);
  if (payment.providerPaymentId !== invoice.payment_id || payment.metadata.invoice_id !== invoice.id ||
    payment.orderId !== invoice.order_id || payment.amountMinor !== op.amount_minor || payment.currency !== op.currency ||
    invoice.amount_paid !== op.amount_minor || invoice.currency !== op.currency) {
    throw new Error("Recurring payment/invoice amount or binding mismatch.");
  }
  if (payment.status === "refunded" && payment.metadata.amount_refunded === op.amount_minor) {
    const { data: recorded, error } = await client.from("platform_payments").select("id")
      .eq("provider_payment_id", payment.providerPaymentId).eq("provider_subscription_id", op.provider_subscription_id).eq("provider_invoice_id", invoice.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (recorded) {
      const { error: refundError } = await client.rpc("confirm_platform_pricing_refund", { p_payment: recorded.id,
        p_provider_payment: payment.providerPaymentId, p_amount: payment.amountMinor, p_currency: payment.currency });
      if (refundError) throw new Error(refundError.message);
    }
    return;
  }
  if (!payment.captured || payment.status !== "captured") throw new Error("Recurring payment was not captured.");
  const start = unixIso(invoice.billing_start)!;
  const end = unixIso(invoice.billing_end)!;
  const paidAt = unixIso(invoice.paid_at);
  if (!paidAt || new Date(start) < new Date(op.start_at) || new Date(paidAt) < new Date(op.start_at)) {
    throw new Error("A subscription charge predates its authorised billing start.");
  }
  const { data: paymentId, error } = await client.rpc("settle_platform_recurring_charge", {
    p_operation: op.id, p_payment: payment.providerPaymentId, p_invoice: invoice.id, p_order: payment.orderId,
    p_amount: payment.amountMinor, p_currency: payment.currency, p_start: start, p_end: end,
    p_paid_at: paidAt, p_method: safeMethod(payment.metadata.method),
  });
  if (error) throw new Error(error.message);
  if (paymentId) await schedulePlatformReceipt(client, paymentId);
  else {
    // A worker may have committed settlement and crashed before claiming receipt.
    const { data, error: lookupError } = await client.from("platform_payments").select("id").eq("provider_payment_id", payment.providerPaymentId).single();
    if (lookupError) throw new Error(lookupError.message);
    await schedulePlatformReceipt(client, data.id);
  }
}
export async function processRecurringWebhook(client: Client, credentials: GatewayCredentials, environment: string,
  payload: Record<string, unknown>): Promise<boolean> {
  const eventType = String(payload.event ?? "");
  const nested = payload.payload as { subscription?: { entity?: RazorpaySubscription }; payment?: { entity?: Record<string, unknown> } } | undefined;
  let subscriptionId = nested?.subscription?.entity?.id;
  const payment = nested?.payment?.entity;
  let invoice: RazorpayInvoice | undefined;
  if (!subscriptionId && ["payment.captured", "payment.failed"].includes(eventType) && typeof payment?.invoice_id === "string") {
    invoice = await razorpayClient.fetchInvoice(credentials, payment.invoice_id);
    subscriptionId = invoice.subscription_id;
  }
  if (!subscriptionId) return false;
  if (!SUBSCRIPTION_EVENTS.has(eventType) && !["payment.captured", "payment.failed"].includes(eventType)) return false;
  const remote = await razorpayClient.fetchSubscription(credentials, subscriptionId);
  let query = client.from("platform_billing_operations").select("*");
  const operationId = remote.notes?.fitdesk_billing_operation_id;
  query = operationId ? query.eq("id", operationId) : query.eq("provider_subscription_id", subscriptionId);
  const { data: op, error } = await query.maybeSingle();
  if (error) throw new Error(error.message);
  if (!op) return false; // Another account product; never attach from organization notes alone.
  const failure = eventType === "payment.failed" || eventType === "subscription.pending" || eventType === "subscription.halted";
  await syncRecurringSubscription(client, credentials, environment, op, {
    subscription: remote,
    failureAt: failure ? unixIso(typeof payload.created_at === "number" ? payload.created_at : null) : null,
    failureCode: failure && typeof payment?.error_code === "string" ? payment.error_code.slice(0, 80) : null,
  });
  // Authentication/activation are never treated as financial settlement.
  if ((eventType === "subscription.charged" || eventType === "payment.captured") && typeof payment?.invoice_id === "string") {
    invoice ??= await razorpayClient.fetchInvoice(credentials, payment.invoice_id);
    await settleRecurringInvoice(client, credentials, { ...op, provider_subscription_id: remote.id }, invoice);
  }
  return true;
}
