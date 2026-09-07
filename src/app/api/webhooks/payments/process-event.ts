import "server-only";
import { createServiceClient } from "@/core/db/service-client";
import { isMissingColumnError } from "@/core/db/missing-table";
import { settleGatewayPayment } from "@/features/payments/settle-gateway-payment";

/**
 * The part of a gateway webhook that acts on a verified event, split out of
 * the route so it can be run twice: once when the event arrives, and again
 * when an owner retries one that failed.
 *
 * Audit finding M-12 — `payment_provider_events` recorded a
 * `processing_error` and then nothing ever looked at it or ran it again. A
 * genuine failure (a settle that raced, an amount mismatch, a transient
 * database error) left a member's payment stuck pending forever with the
 * evidence sitting in a table no screen reads. Gateways do retry, but only
 * for a while and only if we answer non-200 — and this route deliberately
 * answers 200 always, because an error makes Razorpay retry forever
 * (plan.md §12.4). So the retry has to be ours.
 *
 * Lives outside src/features/** with the route it came from: it takes the
 * service client, because a webhook has no signed-in user and an owner's
 * retry still has to settle a payment the same way the gateway's own
 * delivery would.
 *
 * Idempotent by construction, because everything it can do is:
 * settleGatewayPayment refuses to settle twice (its guarded UPDATE plus
 * `attach_invoice_number`'s own re-entry check), and the failure branch is
 * guarded on the payment still being pending.
 */

export type GatewayEventForProcessing = {
  status: "succeeded" | "failed" | null;
  orderId: string | null;
  paymentLinkId: string | null;
  referenceId: string | null;
  providerPaymentId: string | null;
  metadata: Record<string, unknown> | null;
  amountMinor: number | null;
  currency: string | null;
};

export type ProcessGatewayEventResult = { ok: true; note: string } | { ok: false; error: string };

export async function processGatewayEvent(
  supabase: ReturnType<typeof createServiceClient>,
  input: {
    organizationId: string;
    provider: "razorpay" | "phonepe";
    event: GatewayEventForProcessing;
  },
): Promise<ProcessGatewayEventResult> {
  const { organizationId, provider, event } = input;

  try {
    const paymentId = await findPaymentId(supabase, organizationId, event);
    if (!paymentId) {
      return { ok: true, note: "No payment in this gym matches the ids on this event." };
    }

    if (event.status === "succeeded") {
      const { data: org } = await supabase
        .from("organizations")
        .select("name")
        .eq("id", organizationId)
        .maybeSingle();

      // Shared with the Standard Checkout verify action, so both routes
      // into "this money landed" allocate one invoice number and send one
      // receipt — the guard lives in there, not here.
      //
      // The observed amount is passed through and checked there. A verified
      // signature only proves the event really came from this gym's
      // gateway; it says nothing about how much was actually collected, and
      // a payment link can be paid partially or reissued at a different
      // figure. Without this the row would be marked paid at its *original*
      // amount, invoiced, and receipted to the member for money that never
      // arrived.
      const settled = await settleGatewayPayment(supabase, {
        organizationId,
        gymName: org?.name ?? "",
        paymentId,
        provider,
        providerPaymentId: event.providerPaymentId,
        providerMetadata: event.metadata,
        confirmedBy: null,
        observedAmountMinor: event.amountMinor,
        observedCurrency: event.currency,
      });

      if (settled.outcome === "amount_mismatch") {
        // Deliberately reported as a failure so it lands in the owner's
        // "needs attention" list, but the gateway did nothing wrong and a
        // retry would change nothing — this one needs a person. The payment
        // stays pending.
        return {
          ok: false,
          error:
            `Amount mismatch: this payment is for ${settled.expectedMinor} ${settled.expectedCurrency}, ` +
            `but ${provider} reported ${settled.observedMinor ?? "no amount"} ${settled.observedCurrency ?? ""}`.trim() +
            ". Left pending for manual review.",
        };
      }

      if (settled.outcome === "not_updated") {
        return { ok: false, error: "The payment could not be marked paid. It is still pending." };
      }

      return {
        ok: true,
        note: settled.outcome === "settled" ? "Payment settled." : "Payment was already settled.",
      };
    }

    if (event.status === "failed") {
      const { error } = await supabase
        .from("payments")
        .update({
          status: "cancelled",
          provider,
          provider_payment_id: event.providerPaymentId,
          provider_metadata: event.metadata,
        })
        .eq("organization_id", organizationId)
        .eq("id", paymentId)
        .eq("status", "pending_confirmation");
      if (error) return { ok: false, error: error.message };
      return { ok: true, note: "Payment marked as failed." };
    }

    return { ok: true, note: "Event needed no action." };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error" };
  }
}

/**
 * Which payments row this event is about, in order of how tightly each
 * candidate is bound to it. A gateway sends several shapes of event for one
 * payment (payment_link.paid, order.paid, payment.captured) and each
 * carries a different subset of ids, so all four routes are needed:
 *
 *   1. the checkout order id — Standard Checkout's own join key;
 *   2. the payment link id — the Payment Links flow's;
 *   3. our own payments.id echoed back in reference_id/notes, which covers
 *      an order whose id was never stored (e.g. migration 0027 not applied);
 *   4. the gateway payment id, for a follow-up event on a payment already
 *      recorded here.
 *
 * Every lookup is scoped to the organization this webhook already
 * authenticated as, so an id lifted from another tenant's payload finds
 * nothing. Status is deliberately not filtered here — telling "already
 * settled" apart from "unknown payment" is the settle step's job.
 */
async function findPaymentId(
  supabase: ReturnType<typeof createServiceClient>,
  organizationId: string,
  event: { orderId: string | null; paymentLinkId: string | null; referenceId: string | null; providerPaymentId: string | null },
): Promise<string | null> {
  const candidates: Array<[column: string, value: string | null]> = [
    ["provider_order_id", event.orderId],
    ["payment_link_id", event.paymentLinkId],
    ["id", event.referenceId],
    ["provider_payment_id", event.providerPaymentId],
  ];

  for (const [column, value] of candidates) {
    if (!value) continue;
    const { data, error } = await supabase
      .from("payments")
      .select("id")
      .eq("organization_id", organizationId)
      .eq(column, value)
      .maybeSingle();
    if (error) {
      // A column this deployment doesn't have yet (0027), or a malformed
      // uuid in `reference_id`. Neither should stop the other lookups.
      if (!isMissingColumnError(error) && error.code !== "22P02") {
        console.error(`Payment webhook lookup by ${column} failed`, error.message);
      }
      continue;
    }
    if (data) return data.id;
  }
  return null;
}
