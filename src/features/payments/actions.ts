"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits } from "@/core/money/format";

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

  const supabase = await createClient();
  const { error } = await supabase.from("payments").insert({
    organization_id: ctx.organization.id,
    branch_id: ctx.currentBranch.id,
    member_id: parsed.data.memberId,
    subscription_id: parsed.data.subscriptionId || null,
    amount_minor: amountMinor,
    currency: ctx.organization.default_currency,
    method: parsed.data.method,
    status: parsed.data.method === "upi" ? "pending_confirmation" : "succeeded",
    reference: parsed.data.reference || null,
    recorded_by: ctx.userId,
  });

  if (error) {
    return { error: `Couldn't record this payment: ${error.message}` };
  }

  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard/payments");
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
