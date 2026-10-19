import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { attachInvoiceNumber } from "@/features/payments/invoice-number";
import { deliverPaymentReceipt } from "@/features/payments/receipt-delivery";
import { createNotification } from "@/features/notifications/create-notification";
import { materialiseRenewalIntent } from "@/features/subscriptions/renewal-intent";

export type SettleGatewayPaymentInput = {
  organizationId: string;
  gymName: string;
  paymentId: string;
  provider: "razorpay" | "phonepe";
  providerPaymentId: string | null;
  providerMetadata: Record<string, unknown> | null;
  /** The signed-in user when a human triggered this (Standard Checkout run
   * from the dashboard); null for a webhook, which has no user. */
  confirmedBy?: string | null;
  /** What the gateway says actually moved. **Required** — pass an explicit
   * null only when the caller has already verified the amount itself
   * server-to-server (the Standard Checkout action re-reads the payment from
   * Razorpay and compares before calling here). A webhook must always pass
   * the figure out of the event, because a signature proves the event is
   * genuine, not that the right money arrived. */
  observedAmountMinor: number | null;
  observedCurrency: string | null;
};

export type SettleGatewayPaymentResult =
  /** This call is the one that moved the row to succeeded. */
  | { outcome: "settled"; invoiceNumber: string | null }
  /** Someone else got there first — another webhook event for the same
   * money, a manual owner confirm, or a double click. Not an error. */
  | { outcome: "already_settled" }
  /** The guarded update matched nothing we can account for — most likely
   * RLS refused it (payments UPDATE is owner-only, see migration 0025).
   * The caller must not tell anyone the payment is paid. */
  | { outcome: "not_updated" }
  /** The gateway moved a different amount than this payment is for. Nothing
   * is settled, no invoice number is burned, no receipt goes out, and the
   * row stays pending so a human resolves it. */
  | {
      outcome: "amount_mismatch";
      expectedMinor: number;
      observedMinor: number | null;
      expectedCurrency: string;
      observedCurrency: string | null;
    };

/**
 * The single "a gateway says this money landed — record it" path, shared by
 * the payments webhook (service client, no user) and the Standard Checkout
 * verify action (RLS client, owner). Both need identical behaviour, and the
 * expensive mistake is doing it twice: an invoice number is a real, gapless,
 * customer-facing document number, so re-running this must never allocate a
 * second one or email a second receipt.
 *
 * That safety comes from ordering, not from a lock: the status-guarded
 * UPDATE happens FIRST with no invoice number attached, and only a row this
 * call actually transitioned gets one allocated afterwards. Razorpay can and
 * does send several success events for one payment (payment.captured and
 * order.paid), and an owner can confirm manually in the same instant — every
 * one of those after the first lands on `already_settled` and does nothing.
 */
export async function settleGatewayPayment(
  supabase: SupabaseClient<Database>,
  input: SettleGatewayPaymentInput,
): Promise<SettleGatewayPaymentResult> {
  // Read before writing, so the amount can be checked against the row while
  // it is still pending. This does not weaken the idempotency below — the
  // status-guarded UPDATE is still the atomic point that decides which
  // concurrent caller wins; this is an early-out and the money gate.
  const { data: before } = await supabase
    .from("payments")
    .select("status, amount_minor, currency")
    .eq("organization_id", input.organizationId)
    .eq("id", input.paymentId)
    .maybeSingle();

  if (before && before.status !== "pending_confirmation") {
    return { outcome: "already_settled" };
  }

  if (before && input.observedAmountMinor !== null) {
    const amountMatches = input.observedAmountMinor === before.amount_minor;
    // Currency is only compared when the gateway actually reported one;
    // Razorpay always does, but a provider that doesn't shouldn't block a
    // payment whose amount is otherwise exactly right.
    const currencyMatches =
      input.observedCurrency === null ||
      input.observedCurrency.toUpperCase() === before.currency.toUpperCase();

    if (!amountMatches || !currencyMatches) {
      return {
        outcome: "amount_mismatch",
        expectedMinor: before.amount_minor,
        observedMinor: input.observedAmountMinor,
        expectedCurrency: before.currency,
        observedCurrency: input.observedCurrency,
      };
    }
  }

  const { data: updated, error } = await supabase
    .from("payments")
    .update({
      status: "succeeded",
      provider: input.provider,
      provider_payment_id: input.providerPaymentId,
      provider_metadata: input.providerMetadata,
      confirmed_by: input.confirmedBy ?? null,
      confirmed_at: new Date().toISOString(),
    })
    .eq("organization_id", input.organizationId)
    .eq("id", input.paymentId)
    .eq("status", "pending_confirmation")
    .select("id, branch_id, amount_minor, currency")
    .maybeSingle();

  if (error) {
    // A duplicate provider_payment_id (23505) means this same gateway
    // payment is already recorded on some row — treat it as settled rather
    // than surfacing a constraint violation to a payer.
    if (error.code === "23505") return { outcome: "already_settled" };
    throw new Error(error.message);
  }

  if (!updated) {
    // Zero rows can mean either "no longer pending" or "RLS filtered it
    // out"; re-read to tell those apart, because they need opposite
    // answers given to the caller.
    const { data: current } = await supabase
      .from("payments")
      .select("status")
      .eq("organization_id", input.organizationId)
      .eq("id", input.paymentId)
      .maybeSingle();
    return current && current.status !== "pending_confirmation"
      ? { outcome: "already_settled" }
      : { outcome: "not_updated" };
  }

  // Only a row THIS call transitioned gets here, which is what makes the
  // membership the payment was buying safe to materialise exactly once.
  const materialised = await materialiseRenewalIntent(supabase, {
    organizationId: input.organizationId,
    gymName: input.gymName,
    paymentId: updated.id,
    createdBy: input.confirmedBy ?? null,
    // The payment notification written below is this settlement's one row.
    skipNotification: true,
  });
  if (materialised.outcome === "failed") {
    // The money is settled and must stay settled — a membership that
    // couldn't be created is a problem for a human to fix, not a reason to
    // un-take a payment. Logged loudly; the intent stays on the row.
    console.error(
      `settleGatewayPayment: payment ${updated.id} settled but its membership was not created: ${materialised.message}`,
    );
  }

  // One call, not allocate-then-update: the number and the row it goes on
  // now commit or roll back together (audit M-1).
  const invoiceNumber = await attachInvoiceNumber(supabase, updated.id, input.gymName);

  await createNotification(supabase, {
    organizationId: input.organizationId,
    branchId: updated.branch_id,
    type: "payment_received",
    title: "Payment received",
    description: formatMinor(updated.amount_minor, updated.currency),
    entityType: "payment",
    entityId: updated.id,
    createdBy: input.confirmedBy ?? null,
  });

  // Off the response's critical path — the payer shouldn't wait on SMTP,
  // and the gateway shouldn't be kept waiting for a 200 by it either.
  const { organizationId, gymName } = input;
  const paymentId = updated.id;
  after(() => deliverPaymentReceipt(supabase, { organizationId, gymName, paymentId }));

  return { outcome: "settled", invoiceNumber };
}
