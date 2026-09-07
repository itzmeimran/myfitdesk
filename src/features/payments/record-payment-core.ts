import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { toMinorUnits } from "@/core/money/format";
import { attachInvoiceNumber } from "@/features/payments/invoice-number";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";
import { resolvePaidAtInstant } from "@/features/payments/paid-at";
import { createNotification } from "@/features/notifications/create-notification";
import { formatMinor } from "@/core/money/format";
import { AMOUNT_OUT_OF_RANGE, isAcceptableAmountMinor } from "@/core/validation/limits";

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
  /** Acknowledgement that an apparently identical payment was just recorded
   * for this member. Without it, a matching recent payment stops the write
   * and comes back as `duplicateSuspected` so the user can look before
   * taking the money twice. Required rather than defaulted, so a new call
   * site has to decide deliberately. */
  confirmDuplicate: boolean;
};

export type RecordPaymentResult = {
  error: string | null;
  paymentId?: string;
  /** Nothing was written — the same member/amount/method was recorded a few
   * minutes ago, possibly by a colleague whose rows this user cannot see. */
  duplicateSuspected?: boolean;
};

/** How far back a matching payment counts as a likely double-entry. Long
 * enough to catch "did you already take this?" at a busy desk, short enough
 * that a member genuinely paying the same amount twice in a day (two
 * separate months of a plan, say) isn't constantly challenged. */
const DUPLICATE_WINDOW_MINUTES = 15;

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
  if (!isAcceptableAmountMinor(amountMinor)) {
    return { error: AMOUNT_OUT_OF_RANGE };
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

  // Ask before taking the money twice. This goes through a SECURITY DEFINER
  // function (migration 0041) rather than a plain query on purpose: since
  // migration 0025 a staff member can only read payments they recorded
  // themselves, so a direct query would never see a colleague's — which is
  // precisely the duplicate worth catching at a shared front desk. The
  // function answers only yes/no about the payment being typed right now, so
  // it reveals nothing the caller doesn't already have in front of them.
  //
  // A failure here must never block taking a payment, so it degrades to
  // "not a duplicate" rather than surfacing an error.
  if (!input.confirmDuplicate) {
    const { data: isDuplicate, error: duplicateError } = await supabase.rpc(
      "recent_duplicate_payment_exists",
      {
        p_member_id: input.memberId,
        p_amount_minor: amountMinor,
        p_method: input.method,
        p_window_minutes: DUPLICATE_WINDOW_MINUTES,
      },
    );

    if (duplicateError) {
      console.error(`duplicate-payment check failed, allowing: ${duplicateError.message}`);
    } else if (isDuplicate === true) {
      return { error: null, duplicateSuspected: true };
    }
  }

  const isImmediatelySucceeded = input.method !== "upi";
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
      paid_at: paidAt,
    })
    .select("id")
    .single();

  if (error) {
    return { error: `Couldn't record this payment: ${error.message}` };
  }

  if (isImmediatelySucceeded) {
    // Numbered only once the row exists — allocating first is what left
    // gaps in the sequence whenever the insert failed (audit M-1).
    await attachInvoiceNumber(supabase, data.id, ctx.organization.name);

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
