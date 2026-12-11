"use server";

import { gymOperationLocked } from "@/core/auth/gym-restrictions";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError } from "@/core/db/missing-table";
import { canConfirmPayments } from "@/core/auth/permissions";
import { checkRateLimit } from "@/core/rate-limit";
import { getGatewayClient } from "@/features/payment-gateway/clients";
import { resolveOrgGateway } from "@/features/payment-gateway/server/credentials";
import { loadGatewaySecrets } from "@/features/payment-gateway/server/secrets";
import { MIN_AMOUNT_MINOR, RazorpayError } from "@/features/payment-gateway/providers/razorpay";
import { settleGatewayPayment } from "@/features/payments/settle-gateway-payment";

/**
 * Razorpay Standard Checkout, server side — the two calls that bracket the
 * checkout.js modal (see components/RazorpayCheckoutButton.tsx).
 *
 * These are Server Actions rather than public REST routes on purpose. The
 * amount must never be a number the browser sends: it is read here off the
 * `payments` row being settled, so the worst a tampered client can do is
 * pay the correct amount for a payment that already exists. Actions also
 * inherit this app's session and tenancy resolution (`getSessionContext()`
 * plus RLS) instead of each re-implementing authentication, which a bare
 * public /api/create-order would have to.
 *
 * Both are owner-gated, matching the `payments_confirm_owner` RLS policy
 * (migration 0025): UPDATE on `payments` is owner-only, so a staff-run
 * checkout would take the member's money and then be unable to mark the
 * payment paid. Staff keep the "Send payment link" path, which the webhook
 * settles under the service role.
 */

export type CheckoutErrorCode =
  | "invalid_input"
  | "forbidden"
  | "not_found"
  | "not_pending"
  | "amount_too_small"
  | "no_gateway"
  | "unauthorized_keys"
  | "gateway_error"
  | "rate_limited"
  | "signature_mismatch"
  | "not_captured"
  | "amount_mismatch"
  | "not_settled";

/** Everything checkout.js needs to open the modal. `key` is the Razorpay
 * Key ID, which is publishable by design (it identifies the account the
 * modal collects for) — returned from here rather than baked into a
 * NEXT_PUBLIC_ build-time var precisely because each gym has a different
 * one. The Key Secret is never part of this object. */
export type CheckoutSession = {
  key: string;
  orderId: string;
  amountMinor: number;
  currency: string;
  gymName: string;
  description: string;
  prefill: { name: string; email: string; contact: string };
  notes: Record<string, string>;
  /** True when this is a Razorpay test key rather than a live one — the UI
   * says so out loud, so nobody mistakes a test capture for real money. */
  testMode: boolean;
};

export type CreateCheckoutOrderResult = {
  error: string | null;
  code?: CheckoutErrorCode;
  session?: CheckoutSession;
};

function describeGatewayError(err: unknown): { error: string; code: CheckoutErrorCode } {
  if (err instanceof RazorpayError) {
    if (err.kind === "unauthorized") return { error: err.message, code: "unauthorized_keys" };
    if (err.kind === "invalid_request") return { error: err.message, code: "invalid_input" };
    return { error: err.message, code: "gateway_error" };
  }
  return { error: err instanceof Error ? err.message : "The payment gateway didn't respond.", code: "gateway_error" };
}

/** Step 1: create the Razorpay order this payment will be collected
 * against. Never changes payments.status — an order is only an intent. */
export async function createCheckoutOrder(paymentId: string): Promise<CreateCheckoutOrderResult> {
  const parsedId = z.string().uuid().safeParse(paymentId);
  if (!parsedId.success) return { error: "Invalid payment.", code: "invalid_input" };

  const ctx = await getSessionContext();
  if (!canConfirmPayments(ctx.role)) {
    return { error: "Only an owner can collect a payment through checkout.", code: "forbidden" };
  }
  if (!(await checkRateLimit(`payment-gateway:checkout-order:${ctx.organization.id}`, 30, 10 * 60 * 1000))) {
    return { error: "Too many checkout attempts. Wait a few minutes and try again.", code: "rate_limited" };
  }

  const supabase = await createClient();
  const [paymentsPaused, editsPaused] = await Promise.all([
    gymOperationLocked(supabase, ctx.organization.id, "block_payments"),
    gymOperationLocked(supabase, ctx.organization.id, "block_financial_edits"),
  ]);
  if (paymentsPaused || editsPaused) return { error: "New collections are restricted for this gym.", code: "forbidden" };

  const { data: payment, error: paymentError } = await supabase
    .from("payments")
    .select("id, member_id, amount_minor, currency, status")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsedId.data)
    .maybeSingle();
  if (paymentError) return { error: `Couldn't load this payment: ${paymentError.message}`, code: "gateway_error" };
  if (!payment) return { error: "Payment not found.", code: "not_found" };
  if (payment.status !== "pending_confirmation") {
    return { error: "This payment has already been resolved.", code: "not_pending" };
  }
  if (payment.amount_minor < MIN_AMOUNT_MINOR) {
    return {
      error: `Razorpay can't collect less than ${MIN_AMOUNT_MINOR / 100} ${payment.currency}.`,
      code: "amount_too_small",
    };
  }

  const { data: integration } = await supabase
    .from("payment_gateway_integrations")
    .select("provider, status, key_id")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  const secrets = await loadGatewaySecrets(supabase, ctx.organization.id);

  const gateway = resolveOrgGateway(integration ? { ...integration, ...secrets } : null);
  if (!gateway) {
    return { error: "Connect a payment gateway in Settings first.", code: "no_gateway" };
  }

  const { data: member } = await supabase
    .from("members")
    .select("first_name, last_name, phone_e164, email")
    .eq("organization_id", ctx.organization.id)
    .eq("id", payment.member_id)
    .maybeSingle();

  const memberName = member ? [member.first_name, member.last_name].filter(Boolean).join(" ") : "";
  const client = getGatewayClient(gateway.provider);

  let order;
  try {
    order = await client.createCheckoutOrder(gateway.credentials, {
      amountMinor: payment.amount_minor,
      currency: payment.currency,
      receipt: payment.id,
      notes: { fitdesk_payment_id: payment.id, fitdesk_organization_id: ctx.organization.id },
    });
  } catch (err) {
    return describeGatewayError(err);
  }

  // Razorpay booked something other than what was asked for — refuse
  // rather than collect the wrong sum against this row.
  if (order.amountMinor !== payment.amount_minor || order.currency !== payment.currency) {
    return { error: "The gateway returned a different amount. Try again.", code: "amount_mismatch" };
  }

  // Persist the join key so a webhook arriving after this browser closes
  // can still find this row. A failure here is logged, not fatal — the
  // order.notes fallback in the webhook parser covers the same ground.
  const { error: saveError } = await supabase
    .from("payments")
    .update({ provider: gateway.provider, provider_order_id: order.orderId })
    .eq("organization_id", ctx.organization.id)
    .eq("id", payment.id);
  if (saveError) {
    console.error(
      isMissingColumnError(saveError)
        ? "payments.provider_order_id is missing — apply supabase/migrations/0027_checkout_orders.sql"
        : `Couldn't store the checkout order id: ${saveError.message}`,
    );
  }

  return {
    error: null,
    session: {
      key: gateway.credentials.keyId,
      orderId: order.orderId,
      amountMinor: order.amountMinor,
      currency: order.currency,
      gymName: ctx.organization.name,
      description: memberName ? `Membership payment — ${memberName}` : "Membership payment",
      prefill: { name: memberName, email: member?.email ?? "", contact: member?.phone_e164 ?? "" },
      notes: { fitdesk_payment_id: payment.id },
      testMode: gateway.credentials.keyId.startsWith("rzp_test_"),
    },
  };
}

const verifySchema = z.object({
  paymentId: z.string().uuid("Invalid payment."),
  razorpayOrderId: z.string().trim().min(1, "Missing order id."),
  razorpayPaymentId: z.string().trim().min(1, "Missing payment id."),
  razorpaySignature: z.string().trim().min(1, "Missing signature."),
});

export type VerifyCheckoutResult = {
  error: string | null;
  code?: CheckoutErrorCode;
  invoiceNumber?: string | null;
};

/**
 * Step 3: verify what the browser came back with, then settle.
 *
 * Two independent checks have to pass before this marks anything paid, and
 * the order matters:
 *   1. the HMAC over `order_id|payment_id` — proves the ids were issued by
 *      Razorpay for this account and were not edited in the browser;
 *   2. a server-to-server re-read of the payment — proves the money was
 *      actually captured, for the right amount, against the right order.
 * A signature alone establishes authenticity, not payment: a client
 * replaying a genuine older signature would clear (1) and fail (2).
 */
export async function verifyCheckoutPayment(input: {
  paymentId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): Promise<VerifyCheckoutResult> {
  const parsed = verifySchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Incomplete payment response.", code: "invalid_input" };
  }

  const ctx = await getSessionContext();
  if (!canConfirmPayments(ctx.role)) {
    return { error: "Only an owner can confirm a payment.", code: "forbidden" };
  }

  const supabase = await createClient();

  // select("*") rather than a column list so this still works on a
  // deployment where migration 0027 hasn't been applied yet — the extra
  // column is simply absent from the row instead of erroring the query.
  const { data: payment, error: paymentError } = await supabase
    .from("payments")
    .select("*")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.paymentId)
    .maybeSingle();
  if (paymentError) return { error: `Couldn't load this payment: ${paymentError.message}`, code: "gateway_error" };
  if (!payment) return { error: "Payment not found.", code: "not_found" };
  if (payment.status === "succeeded") {
    // The webhook beat the browser back. Not an error to the person who
    // just paid — it is the outcome they wanted.
    return { error: null, invoiceNumber: payment.invoice_number ?? null };
  }
  if (payment.status !== "pending_confirmation") {
    return { error: "This payment has already been resolved.", code: "not_pending" };
  }

  const storedOrderId = payment.provider_order_id ?? null;
  if (storedOrderId && storedOrderId !== parsed.data.razorpayOrderId) {
    return { error: "This response belongs to a different order.", code: "signature_mismatch" };
  }

  const { data: integration } = await supabase
    .from("payment_gateway_integrations")
    .select("provider, status, key_id")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  const secrets = await loadGatewaySecrets(supabase, ctx.organization.id);

  const gateway = resolveOrgGateway(integration ? { ...integration, ...secrets } : null);
  if (!gateway) return { error: "No payment gateway is connected.", code: "no_gateway" };

  const client = getGatewayClient(gateway.provider);

  const signatureOk = client.verifyCheckoutSignature(gateway.credentials, {
    orderId: parsed.data.razorpayOrderId,
    providerPaymentId: parsed.data.razorpayPaymentId,
    signature: parsed.data.razorpaySignature,
  });
  if (!signatureOk) {
    // Deliberately leaves the payment pending. Never mark paid on a
    // signature this app cannot reproduce.
    return {
      error: "This payment couldn't be verified and has been left pending. Check Razorpay before confirming it.",
      code: "signature_mismatch",
    };
  }

  let snapshot;
  try {
    snapshot = await client.fetchPayment(gateway.credentials, parsed.data.razorpayPaymentId);
  } catch (err) {
    return describeGatewayError(err);
  }

  if (snapshot.orderId && snapshot.orderId !== parsed.data.razorpayOrderId) {
    return { error: "That payment belongs to a different order.", code: "signature_mismatch" };
  }
  if (snapshot.amountMinor !== payment.amount_minor || snapshot.currency !== payment.currency) {
    return { error: "The amount Razorpay captured doesn't match this payment.", code: "amount_mismatch" };
  }
  if (!snapshot.captured) {
    // "authorized" means the money is held but not taken — real for
    // accounts with auto-capture off. Leaving it pending is correct: the
    // capture webhook settles it when it lands.
    return {
      error:
        snapshot.status === "authorized"
          ? "Razorpay has authorised this payment but not captured it yet. It will confirm on its own shortly."
          : `Razorpay reports this payment as "${snapshot.status}".`,
      code: "not_captured",
    };
  }

  // The amount was already checked above against this same snapshot, so
  // this cannot fire here — it is passed anyway because the check now lives
  // in settleGatewayPayment, and a caller that could opt out of it by
  // omitting a field is exactly how the webhook came to be missing it.
  const result = await settleGatewayPayment(supabase, {
    organizationId: ctx.organization.id,
    gymName: ctx.organization.name,
    paymentId: payment.id,
    provider: gateway.provider,
    providerPaymentId: snapshot.providerPaymentId,
    providerMetadata: snapshot.metadata,
    confirmedBy: ctx.userId,
    observedAmountMinor: snapshot.amountMinor,
    observedCurrency: snapshot.currency,
  });

  if (result.outcome === "amount_mismatch") {
    return {
      error: "The amount Razorpay captured doesn't match this payment.",
      code: "amount_mismatch",
    };
  }

  if (result.outcome === "not_updated") {
    return {
      error: "The payment went through but couldn't be marked paid here. Check it in Razorpay before retrying.",
      code: "not_settled",
    };
  }

  revalidatePath("/dashboard/payments");
  revalidatePath(`/dashboard/members/${payment.member_id}`);

  return { error: null, invoiceNumber: result.outcome === "settled" ? result.invoiceNumber : null };
}
