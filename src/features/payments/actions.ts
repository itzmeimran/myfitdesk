"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits } from "@/core/money/format";
import { allocateInvoiceNumber } from "@/features/payments/invoice-number";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";

const PAYMENT_METHODS = ["cash", "upi", "card", "bank_transfer", "cheque"] as const;

const recordPaymentSchema = z.object({
  memberId: z.string().uuid(),
  // .nullish(): the subscriptionId <select> only renders when the member has
  // subscriptions, so FormData.get() returns null (not undefined) otherwise.
  subscriptionId: z.string().uuid().nullish().or(z.literal("")),
  amountRupees: z.string().min(1, "Enter an amount."),
  method: z.enum(PAYMENT_METHODS),
  reference: z.string().trim().nullish(),
});

export type RecordPaymentState = { error: string | null };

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
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const amountMinor = toMinorUnits(parsed.data.amountRupees);
  if (amountMinor === null || amountMinor <= 0) {
    return { error: "Enter a valid amount greater than zero." };
  }

  const ctx = await getSessionContext();
  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to record a payment against yet." };
  }

  const isImmediatelySucceeded = parsed.data.method !== "upi";
  const supabase = await createClient();
  const invoiceNumber = isImmediatelySucceeded
    ? await allocateInvoiceNumber(supabase, ctx.organization.id, ctx.currentBranch.id, ctx.organization.name)
    : null;
  const { data, error } = await supabase
    .from("payments")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: ctx.currentBranch.id,
      member_id: parsed.data.memberId,
      subscription_id: parsed.data.subscriptionId || null,
      amount_minor: amountMinor,
      currency: ctx.organization.default_currency,
      method: parsed.data.method,
      status: isImmediatelySucceeded ? "succeeded" : "pending_confirmation",
      reference: parsed.data.reference || null,
      recorded_by: ctx.userId,
      invoice_number: invoiceNumber,
    })
    .select("id")
    .single();

  if (error) {
    return { error: `Couldn't record this payment: ${error.message}` };
  }

  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard/payments");

  // UPI payments email their receipt from confirmPayment() instead, once an
  // owner actually confirms them — they aren't "succeeded" yet at this point.
  if (isImmediatelySucceeded) {
    const organizationId = ctx.organization.id;
    const gymName = ctx.organization.name;
    const paymentId = data.id;
    after(() => sendPaymentReceiptEmail(supabase, { organizationId, gymName, paymentId }));
  }

  return { error: null };
}

export async function confirmPayment(formData: FormData): Promise<void> {
  const paymentId = z.string().uuid().parse(formData.get("paymentId"));
  const ctx = await getSessionContext();
  const supabase = await createClient();

  const { data: payment } = await supabase
    .from("payments")
    .select("branch_id, status")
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

  const invoiceNumber = await allocateInvoiceNumber(supabase, ctx.organization.id, payment.branch_id, ctx.organization.name);

  // The .eq("status", ...) guard is defense-in-depth against the narrow
  // race between the check above and this write (e.g. a gateway webhook
  // confirming the same payment in between) — the pre-check above is what
  // actually stops the common case (a double form-submit).
  const { error } = await supabase
    .from("payments")
    .update({
      status: "succeeded",
      confirmed_by: ctx.userId,
      confirmed_at: new Date().toISOString(),
      invoice_number: invoiceNumber,
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId)
    .eq("status", "pending_confirmation");

  if (error) {
    throw new Error(`Couldn't confirm this payment: ${error.message}`);
  }

  revalidatePath("/dashboard/payments");

  const organizationId = ctx.organization.id;
  const gymName = ctx.organization.name;
  after(() => sendPaymentReceiptEmail(supabase, { organizationId, gymName, paymentId }));
}

export async function cancelPendingPayment(formData: FormData): Promise<void> {
  const paymentId = z.string().uuid().parse(formData.get("paymentId"));
  const ctx = await getSessionContext();
  const supabase = await createClient();

  const { error } = await supabase
    .from("payments")
    .update({ status: "cancelled", confirmed_by: ctx.userId, confirmed_at: new Date().toISOString() })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId);

  if (error) {
    throw new Error(`Couldn't reject this payment: ${error.message}`);
  }

  revalidatePath("/dashboard/payments");
}
