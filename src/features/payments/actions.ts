"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits, formatMinor } from "@/core/money/format";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { sendEmail } from "@/features/email/email.service";
import { paymentReceiptEmail } from "@/features/email/templates";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
};

/** Sends the payment-receipt email for one succeeded payment, if the member
 * has an email on file. Shared by recordPayment (cash/card/etc. — succeeds
 * immediately) and confirmPayment (UPI — succeeds once the owner confirms
 * it), since both are "a payment just became succeeded" from the member's
 * point of view. */
async function sendPaymentReceiptEmail(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; paymentId: string },
): Promise<void> {
  const { data: payment } = await supabase
    .from("payments")
    .select("member_id, amount_minor, currency, method, subscription_id, paid_at")
    .eq("organization_id", params.organizationId)
    .eq("id", params.paymentId)
    .maybeSingle();
  if (!payment) return;

  const { data: member } = await supabase
    .from("members")
    .select("email, first_name, last_name")
    .eq("organization_id", params.organizationId)
    .eq("id", payment.member_id)
    .maybeSingle();
  if (!member?.email) return;

  let membershipName: string | null = null;
  if (payment.subscription_id) {
    const { data: subscription } = await supabase
      .from("member_subscriptions")
      .select("plan_name_snapshot")
      .eq("organization_id", params.organizationId)
      .eq("id", payment.subscription_id)
      .maybeSingle();
    membershipName = subscription?.plan_name_snapshot ?? null;
  }

  const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");
  const { subject, html, text } = paymentReceiptEmail({
    memberName,
    gymName: params.gymName,
    amount: formatMinor(payment.amount_minor, payment.currency),
    paymentId: params.paymentId,
    method: PAYMENT_METHOD_LABEL[payment.method] ?? payment.method,
    paidAt: formatIsoDateForDisplay(payment.paid_at.slice(0, 10)),
    membershipName,
  });
  await sendEmail({
    to: member.email,
    subject,
    html,
    text,
    organizationId: params.organizationId,
    memberId: payment.member_id,
    emailType: "payment_receipt",
  });
}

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

  const { error } = await supabase
    .from("payments")
    .update({ status: "succeeded", confirmed_by: ctx.userId, confirmed_at: new Date().toISOString() })
    .eq("organization_id", ctx.organization.id)
    .eq("id", paymentId);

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
