import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { getRecurringGateway } from "./server/platform-gateway";
import { razorpayClient } from "@/features/payment-gateway/providers/razorpay";
import { syncRecurringSubscription } from "./recurring";
import { TERMINAL_RECURRING_STATUSES } from "./autopay-policy";
import type { BillingOperation } from "./autopay-schema";
import { buildOwnerAppLink } from "@/features/owner-notifications/app-links";
import { gymOwnerNotificationEmail } from "@/features/email/templates";
import { sendSystemEmail } from "@/features/email/system-email";
import { ensureCurrentRenewalPlan } from "./renewal-plan";

type Client = SupabaseClient<Database>;
export async function prepareAutoPayPriceChange(client: Client, operation: BillingOperation) {
  const { data, error } = await client.rpc("prepare_platform_autopay_repricing", { p_operation: operation.id });
  if (error || !data) throw new Error(error?.message ?? "Couldn't check the current renewal price.");
  return data;
}

/** One durable operation is reused for cancellation/reconciliation. No new
 * mandate or debit is created here: the owner must explicitly authorize it. */
export async function reconcileAutoPayPriceChange(client: Client, operation: BillingOperation) {
  let op = await prepareAutoPayPriceChange(client, operation);
  if (!op.price_change_status || op.price_change_status === "superseded") return op;
  const { credentials, environment } = getRecurringGateway();
  if (op.environment !== environment) throw new Error("Price-change environment mismatch.");
  try {
    if (op.state !== "failed") {
      const remote = op.provider_subscription_id
        ? await razorpayClient.fetchSubscription(credentials, op.provider_subscription_id)
        : await razorpayClient.findSubscriptionByOperation(credentials, op.id, op.created_at);
      if (!remote) throw new Error("Previous mandate creation is still being reconciled. Contact support.");
      // Validates the server binding before a cancellation API mutation.
      await syncRecurringSubscription(client, credentials, environment, op, { subscription: remote });
      op = { ...op, provider_subscription_id: remote.id };
      if (!TERMINAL_RECURRING_STATUSES.has(remote.status)) {
        await razorpayClient.cancelSubscription(credentials, remote.id, false);
      }
      await syncRecurringSubscription(client, credentials, environment, op, { subscription: remote, reconcile: true });
      await reconcileRefundedPriceCharges(client, op, credentials);
    }
    const { data, error } = await client.from("platform_billing_operations").select("*").eq("id", op.id).single();
    if (error) throw new Error(error.message);
    if (data.state !== "terminal" && data.state !== "failed") throw new Error("Razorpay has not confirmed the previous mandate stopped. Try Refresh status shortly.");
    if (data.price_change_status === "review_required") throw new Error("A payment at the previous price needs provider refund/reconciliation before another collection.");
    // Reconciliation may have settled a pre-edit capture and moved the price
    // boundary to that paid period's end. Notify using the persisted result.
    op = data;
    await ensureCurrentRenewalPlan(client, op.package_id);
    await notifyPriceChange(client, op);
    await clearPriceChangeError(client, op);
    return { ...op, price_change_error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Price change requires support.";
    await client.from("platform_billing_operations").update({ price_change_error: message }).eq("id", op.id);
    await client.from("organization_subscriptions").update({ renewal_price_error: message })
      .eq("organization_id", op.organization_id).eq("provider_subscription_id", op.provider_subscription_id ?? "");
    throw error;
  }
}

async function clearPriceChangeError(client: Client, op: BillingOperation) {
  const { error } = await client.from("platform_billing_operations").update({ price_change_error: null }).eq("id", op.id);
  if (error) throw new Error(error.message);
  const { error: subError } = await client.from("organization_subscriptions").update({ renewal_price_error: null })
    .eq("organization_id", op.organization_id).eq("provider_subscription_id", op.provider_subscription_id ?? "");
  if (subError) throw new Error(subError.message);
}

async function reconcileRefundedPriceCharges(client: Client, op: BillingOperation, credentials: Parameters<typeof razorpayClient.fetchPayment>[0]) {
  const { data: payments, error } = await client.from("platform_payments")
    .select("id, provider_payment_id, provider_invoice_id, amount_minor, currency").eq("organization_id", op.organization_id)
    .eq("status", "succeeded").eq("pricing_review_required", true);
  if (error) throw new Error(error.message);
  for (const row of payments ?? []) {
    if (!row.provider_payment_id) continue;
    const paid = await razorpayClient.fetchPayment(credentials, row.provider_payment_id);
    if (paid.providerPaymentId !== row.provider_payment_id || paid.metadata.invoice_id !== row.provider_invoice_id || paid.amountMinor !== row.amount_minor || paid.currency !== row.currency) throw new Error("Refund payment binding mismatch.");
    if (paid.status !== "refunded" || paid.metadata.amount_refunded !== row.amount_minor) continue;
    const { error: refundError } = await client.rpc("confirm_platform_pricing_refund", {
      p_payment: row.id, p_provider_payment: row.provider_payment_id, p_amount: row.amount_minor, p_currency: row.currency });
    if (refundError) throw new Error(refundError.message);
  }
  // The existing terminal sync derives the remaining review state from ledger.
  await syncRecurringSubscription(client, credentials, op.environment, op, { reconcile: true });
}

async function notifyPriceChange(client: Client, op: BillingOperation) {
  if (!op.price_change_amount_minor || !op.price_change_currency || !op.price_change_effective_at) return;
  const { data: owner, error: ownerError } = await client.from("staff_memberships")
    .select("email, first_name").eq("organization_id", op.organization_id).eq("role", "owner")
    .eq("access_status", "active").is("deletion_requested_at", null).order("created_at").limit(1).maybeSingle();
  if (ownerError) throw new Error(ownerError.message);
  if (!owner?.email) return;
  const { data: claim, error } = await client.from("platform_billing_operations")
    .update({ price_change_notice_claimed_at: new Date().toISOString() }).eq("id", op.id)
    .eq("price_change_amount_minor", op.price_change_amount_minor).eq("price_change_currency", op.price_change_currency)
    .eq("price_change_effective_at", op.price_change_effective_at)
    .is("price_change_notice_claimed_at", null).select("id").maybeSingle();
  if (error) throw new Error(error.message);
  if (!claim) return;
  const date = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "long" }).format(new Date(op.price_change_effective_at));
  const { subject, html, text } = gymOwnerNotificationEmail({ ownerName: owner.first_name ?? "there", gymName: "MyFitDesk", subject: "Your MyFitDesk renewal price has changed",
    message: `Your MyFitDesk renewal price changes from ${formatMinor(op.amount_minor, op.currency)} to ${formatMinor(op.price_change_amount_minor, op.price_change_currency)} from ${date}. Your already-paid access remains unchanged. We are stopping your previous AutoPay mandate. Please open Billing to authorize the updated price or make a manual payment after cancellation is confirmed.`,
    ctaLabel: "Review renewal price", ctaUrl: buildOwnerAppLink("subscription") ?? undefined });
  const result = await sendSystemEmail({ to: owner.email, subject, html, text });
  if (!result.ok) console.error("[billing-autopay] Price-change email requires operator review", op.id);
}

export async function reconcileAutoPayPrices(client: Client) {
  const { environment } = getRecurringGateway();
  const { data: operations, error } = await client.rpc("claim_platform_autopay_price_changes", { p_environment: environment, p_limit: 4 });
  if (error) throw new Error(error.message);
  let completed = 0; let failed = 0;
  for (const op of operations ?? []) {
    const isolation = await client.from("organizations").select("deletion_requested_at").eq("id", op.organization_id).maybeSingle();
    if (isolation.error || !isolation.data || isolation.data.deletion_requested_at) continue;
    try { await reconcileAutoPayPriceChange(client, op); completed++; }
    catch { failed++; }
    finally {
      await client.from("platform_billing_operations").update({ price_change_started_at: null })
        .eq("id", op.id).eq("price_change_started_at", op.price_change_started_at!);
    }
  }
  return { claimed: operations?.length ?? 0, completed, failed };
}
