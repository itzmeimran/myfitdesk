"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { attachInvoiceNumber } from "@/features/payments/invoice-number";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";
import { recordPaymentCore, PAYMENT_METHODS } from "@/features/payments/record-payment-core";
import { createNotification } from "@/features/notifications/create-notification";
import { formatMinor } from "@/core/money/format";
import { MAX, lineField, moneyInputField } from "@/core/validation/limits";

const recordPaymentSchema = z.object({
  memberId: z.string().uuid(),
  // .nullish(): the subscriptionId <select> only renders when the member has
  // subscriptions, so FormData.get() returns null (not undefined) otherwise.
  subscriptionId: z.string().uuid().nullish().or(z.literal("")),
  amountRupees: moneyInputField("Enter an amount."),
  method: z.enum(PAYMENT_METHODS),
  reference: lineField(MAX.line).nullish(),
  // .nullish(): an empty/omitted date input still means "today" — resolved
  // (and re-validated against the future) in recordPaymentCore, which is
  // where the member's actual branch timezone is known.
  paidAtDate: z.string().trim().nullish(),
});

export type RecordPaymentState = {
  error: string | null;
  /** Nothing was recorded — an apparently identical payment was taken a few
   * minutes ago. The form asks, then re-submits with confirmDuplicate. */
  duplicateSuspected?: boolean;
};

export async function recordPayment(
  _prev: RecordPaymentState,
  formData: FormData,
): Promise<RecordPaymentState> {
  const parsed = recordPaymentSchema.safeParse({
    memberId: formData.get("memberId"),
    subscriptionId: formData.get("subscriptionId"),
    amountRupees: formData.get("amountRupees"),
    method: formData.get("method"),
    reference: formData.get("reference"),
    paidAtDate: formData.get("paidAtDate"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();

  const result = await recordPaymentCore(supabase, ctx, {
    memberId: parsed.data.memberId,
    subscriptionId: parsed.data.subscriptionId || null,
    amountRupees: parsed.data.amountRupees,
    method: parsed.data.method,
    reference: parsed.data.reference ?? null,
    paidAtDate: parsed.data.paidAtDate ?? null,
    // Set only on the second pass, once the form has warned the user.
    confirmDuplicate: formData.get("confirmDuplicate") === "1",
  });

  if (result.error) {
    return { error: result.error };
  }

  if (result.duplicateSuspected) {
    // Nothing was written. Let the form ask before taking it twice.
    return { error: null, duplicateSuspected: true };
  }

  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard/payments");

  return { error: null };
}

export async function confirmPayment(formData: FormData): Promise<void> {
  const paymentId = z.string().uuid().parse(formData.get("paymentId"));
  const ctx = await getSessionContext();
  // Mirrors the payments_confirm_owner RLS policy — defense-in-depth, not
  // the only gate, so a non-owner gets a clear message instead of an
  // opaque RLS-filtered-to-zero-rows failure.
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can confirm a payment.");
  }
  const supabase = await createClient();

  const { data: payment } = await supabase
    .from("payments")
    .select("branch_id, status, amount_minor, currency")
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .maybeSingle();

  if (!payment) {
    throw new Error("Payment not found.");
  }
  // Already resolved — by this action on an earlier submit, another tab, or
  // a gateway webhook. Re-confirming would burn a fresh invoice number and
  // overwrite the one already sent on the original receipt email, so this
  // is a no-op, not an error.
  if (payment.status !== "pending_confirmation") {
    revalidatePath("/dashboard/payments");
    return;
  }

  // The .eq("status", ...) guard is defense-in-depth against the narrow
  // race between the check above and this write (e.g. a gateway webhook
  // confirming the same payment in between) — the pre-check above is what
  // actually stops the common case (a double form-submit).
  //
  // No invoice number is attached here. It is allocated only once this
  // update has actually moved a row, the same ordering the gateway webhook
  // uses: allocating first burned a number whenever the guard matched
  // nothing (audit M-1).
  const { data: updated, error } = await supabase
    .from("payments")
    .update({
      status: "succeeded",
      confirmed_by: ctx.userId,
      confirmed_at: new Date().toISOString(),
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .eq("status", "pending_confirmation")
    .select("id")
    .maybeSingle();

  if (error) {
    throw new Error(`Couldn't confirm this payment: ${error.message}`);
  }
  if (!updated) {
    // Something else resolved it between the read above and this write.
    // Nothing to number, notify or receipt — whoever won that race did all
    // three.
    revalidatePath("/dashboard/payments");
    return;
  }

  await attachInvoiceNumber(supabase, paymentId, ctx.organization.name);

  revalidatePath("/dashboard/payments");

  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: payment.branch_id,
    type: "payment_received",
    title: "Payment confirmed",
    description: formatMinor(payment.amount_minor, payment.currency),
    entityType: "payment",
    entityId: paymentId,
    createdBy: ctx.userId,
  });

  const organizationId = ctx.organization.id;
  const gymName = ctx.organization.name;
  after(() => sendPaymentReceiptEmail(supabase, { organizationId, gymName, paymentId }));
}

export async function cancelPendingPayment(formData: FormData): Promise<void> {
  const paymentId = z.string().uuid().parse(formData.get("paymentId"));
  const ctx = await getSessionContext();
  // Mirrors the payments_confirm_owner RLS policy (rejecting is a status
  // change same as confirming) — defense-in-depth, not the only gate.
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can reject a payment.");
  }
  const supabase = await createClient();

  const { data: payment } = await supabase
    .from("payments")
    .select("status")
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .maybeSingle();

  if (!payment) {
    throw new Error("Payment not found.");
  }
  // Already resolved — by this action on an earlier submit, another tab, or
  // (if it went through a gateway) a webhook confirming it in the meantime.
  // Rejecting an already-succeeded payment would erase real, already-
  // receipted revenue, so this is a no-op rather than an error, mirroring
  // confirmPayment's own re-entry guard.
  if (payment.status !== "pending_confirmation") {
    revalidatePath("/dashboard/payments");
    return;
  }

  const { error } = await supabase
    .from("payments")
    .update({ status: "cancelled", confirmed_by: ctx.userId, confirmed_at: new Date().toISOString() })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .eq("status", "pending_confirmation");

  if (error) {
    throw new Error(`Couldn't reject this payment: ${error.message}`);
  }

  revalidatePath("/dashboard/payments");
}

/**
 * Marks a succeeded payment refunded — real accounting/reporting state,
 * not a fabricated one: `refunded` is a genuine payments.status value
 * (migration 0023), distinct from `cancelled` (a payment that never
 * actually succeeded, e.g. a rejected pending UPI transfer). Deliberately
 * scoped to just this payment row — it does not touch the membership
 * term that payment was for; adjusting or cancelling that, if the owner
 * wants that too, is a separate action via the existing sell/cancel
 * flows, not an automatic side effect of a refund.
 */
export async function refundPayment(formData: FormData): Promise<void> {
  const paymentId = z.string().uuid().parse(formData.get("paymentId"));
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can refund a payment.");
  }

  const supabase = await createClient();
  const { data: payment, error: loadError } = await supabase
    .from("payments")
    .select("branch_id, status, amount_minor, currency")
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .maybeSingle();

  if (loadError || !payment) {
    throw new Error("Payment not found.");
  }
  if (payment.status !== "succeeded") {
    throw new Error("Only a succeeded payment can be refunded.");
  }

  const { error } = await supabase
    .from("payments")
    .update({ status: "refunded", refunded_by: ctx.userId, refunded_at: new Date().toISOString() })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .eq("status", "succeeded");

  if (error) {
    throw new Error(`Couldn't refund this payment: ${error.message}`);
  }

  revalidatePath("/dashboard/payments");

  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: payment.branch_id,
    type: "payment_refunded",
    title: "Payment refunded",
    description: formatMinor(payment.amount_minor, payment.currency),
    entityType: "payment",
    entityId: paymentId,
    createdBy: ctx.userId,
  });
}
