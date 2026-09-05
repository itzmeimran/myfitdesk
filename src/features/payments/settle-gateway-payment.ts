import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { allocateInvoiceNumber } from "@/features/payments/invoice-number";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";
import { createNotification } from "@/features/notifications/create-notification";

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
  | { outcome: "not_updated" };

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

  const invoiceNumber = await allocateInvoiceNumber(
    supabase,
    input.organizationId,
    updated.branch_id,
    input.gymName,
  );
  if (invoiceNumber) {
    await supabase.from("payments").update({ invoice_number: invoiceNumber }).eq("id", updated.id);
  }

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
  after(() => sendPaymentReceiptEmail(supabase, { organizationId, gymName, paymentId }));

  return { outcome: "settled", invoiceNumber };
}
