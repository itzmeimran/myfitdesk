import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { toMinorUnits } from "@/core/money/format";
import { allocateInvoiceNumber } from "@/features/payments/invoice-number";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";
import { createNotification } from "@/features/notifications/create-notification";
import { formatMinor } from "@/core/money/format";

export const PAYMENT_METHODS = ["cash", "upi", "card", "bank_transfer", "cheque"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export type RecordPaymentInput = {
  memberId: string;
  subscriptionId: string | null;
  amountRupees: string;
  method: PaymentMethod;
  reference: string | null;
};

export type RecordPaymentResult = { error: string | null; paymentId?: string };

/**
 * The actual "insert a payment row" logic, shared by the standalone
 * `recordPayment` action and the combined `sellMembershipWithPayment`
 * action (Add-Member wizard) so the wizard doesn't have to pay for
 * `getSessionContext()` twice to record one payment.
 */
export async function recordPaymentCore(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  input: RecordPaymentInput,
): Promise<RecordPaymentResult> {
  const amountMinor = toMinorUnits(input.amountRupees);
  if (amountMinor === null || amountMinor <= 0) {
    return { error: "Enter a valid amount greater than zero." };
  }

  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to record a payment against yet." };
  }

  const isImmediatelySucceeded = input.method !== "upi";
  const invoiceNumber = isImmediatelySucceeded
    ? await allocateInvoiceNumber(supabase, ctx.organization.id, ctx.currentBranch.id, ctx.organization.name)
    : null;
  const { data, error } = await supabase
    .from("payments")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: ctx.currentBranch.id,
      member_id: input.memberId,
      subscription_id: input.subscriptionId || null,
      amount_minor: amountMinor,
      currency: ctx.organization.default_currency,
      method: input.method,
      status: isImmediatelySucceeded ? "succeeded" : "pending_confirmation",
      reference: input.reference || null,
      recorded_by: ctx.userId,
      invoice_number: invoiceNumber,
    })
    .select("id")
    .single();

  if (error) {
    return { error: `Couldn't record this payment: ${error.message}` };
  }

  if (isImmediatelySucceeded) {
    await createNotification(supabase, {
      organizationId: ctx.organization.id,
      branchId: ctx.currentBranch.id,
      type: "payment_received",
      title: "Payment received",
      description: formatMinor(amountMinor, ctx.organization.default_currency),
      entityType: "payment",
      entityId: data.id,
      createdBy: ctx.userId,
    });

    const organizationId = ctx.organization.id;
    const gymName = ctx.organization.name;
    const paymentId = data.id;
    after(() => sendPaymentReceiptEmail(supabase, { organizationId, gymName, paymentId }));
  }

  return { error: null, paymentId: data.id };
}
