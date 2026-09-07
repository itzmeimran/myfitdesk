import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { toMinorUnits } from "@/core/money/format";
import { allocateInvoiceNumber } from "@/features/payments/invoice-number";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";
import { resolvePaidAtInstant } from "@/features/payments/paid-at";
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
  /** The day the gym actually received the money, "YYYY-MM-DD" in the
   * member's own branch timezone. Null/omitted keeps the pre-existing
   * behavior — `paid_at` defaults to the moment this row is inserted (see
   * resolvePaidAtInstant). Distinct from `created_at`, which always stays
   * "when this was entered into MyFitDesk" regardless of this field. */
  paidAtDate?: string | null;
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

  // File the payment under the *member's own* branch, not whichever branch
  // happens to be selected in the caller's `?branch=` scope — see the
  // matching comment in sellMembershipCore. A member detail page reached
  // via a stale link or another screen's branch context could otherwise
  // silently record a payment under the wrong branch's revenue/invoice
  // sequence. RLS (members_select) already limits this to a branch the
  // caller can actually see.
  const { data: member, error: memberError } = await supabase
    .from("members")
    .select("branch_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", input.memberId)
    .is("deleted_at", null)
    .maybeSingle();

  if (memberError || !member) {
    return { error: "Couldn't find this member." };
  }
  const branchId = member.branch_id;

  // branches.currency (set at creation from the org's default, but
  // independently editable per plan.md — see createBranch) is the real
  // currency for this branch's money, not organizations.default_currency,
  // which is only a *default* for new branches. Timezone is this same
  // branch's own, needed to validate/resolve the payment date below.
  const { data: branch, error: branchError } = await supabase
    .from("branches")
    .select("currency, timezone")
    .eq("organization_id", ctx.organization.id)
    .eq("id", branchId)
    .maybeSingle();
  if (branchError || !branch) {
    return { error: "Couldn't find this member's branch." };
  }
  const currency = branch.currency;

  const paidAtResolution = resolvePaidAtInstant(input.paidAtDate, branch.timezone);
  if (paidAtResolution.error) {
    return { error: paidAtResolution.error };
  }
  const paidAt = paidAtResolution.instant;

  const isImmediatelySucceeded = input.method !== "upi";
  const invoiceNumber = isImmediatelySucceeded
    ? await allocateInvoiceNumber(supabase, ctx.organization.id, branchId, ctx.organization.name)
    : null;
  const { data, error } = await supabase
    .from("payments")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: branchId,
      member_id: input.memberId,
      subscription_id: input.subscriptionId || null,
      amount_minor: amountMinor,
      currency,
      method: input.method,
      status: isImmediatelySucceeded ? "succeeded" : "pending_confirmation",
      reference: input.reference || null,
      recorded_by: ctx.userId,
      invoice_number: invoiceNumber,
      paid_at: paidAt,
    })
    .select("id")
    .single();

  if (error) {
    return { error: `Couldn't record this payment: ${error.message}` };
  }

  if (isImmediatelySucceeded) {
    await createNotification(supabase, {
      organizationId: ctx.organization.id,
      branchId,
      type: "payment_received",
      title: "Payment received",
      description: formatMinor(amountMinor, currency),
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
