"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { sellMembershipCore } from "@/features/subscriptions/sell-membership-core";
import { recordPaymentCore, PAYMENT_METHODS } from "@/features/payments/record-payment-core";
import { MAX, RANGE, lineField, moneyInputField } from "@/core/validation/limits";
import { canRecordPayments } from "@/core/auth/permissions";

const sellWithPaymentSchema = z
  .object({
    memberId: z.string().uuid(),
    planId: z.string().uuid().optional().or(z.literal("")),
    startDate: z.string().trim().min(1, "Pick a start date.").max(32, "Pick a valid start date."),
    priceRupees: moneyInputField("Enter the price the member is paying."),
    priceOverrideReason: lineField(MAX.note).nullish(),
    planName: lineField(MAX.label).nullish(),
    durationDays: z.string().nullish(),
    trainerId: z.string().uuid().nullish().or(z.literal("")),
    // Null/omitted when the member picked "Pay later" in the wizard.
    paymentMethod: z.enum(PAYMENT_METHODS).nullish(),
    paymentReference: lineField(MAX.line).nullish(),
    paymentIdempotencyKey: z.string().uuid(),
  })
  .superRefine((val, ctx) => {
    if (!val.planId) {
      if (!val.planName?.trim()) {
        ctx.addIssue({ code: "custom", path: ["planName"], message: "Name this membership." });
      }
      const days = Number(val.durationDays);
      if (
        !val.durationDays ||
        !Number.isInteger(days) ||
        days < RANGE.durationDays.min ||
        days > RANGE.durationDays.max
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["durationDays"],
          message: "Enter how many days this membership runs for.",
        });
      }
    }
  });

export type SellMembershipWithPaymentState = {
  error: string | null;
  subscriptionId?: string;
  endDate?: string;
  paymentRecorded?: boolean;
};

/**
 * Combines sellMembershipCore + recordPaymentCore behind one
 * getSessionContext() resolution and one round trip, for the Add-Member
 * wizard's "Plan & start" + "Payment" steps — see CLAUDE.md's Add-Member
 * performance note (this collapses what was 2 of the wizard's 3 round
 * trips / session resolutions into 1). `amountRupees` is the wizard's
 * already-computed total (plan price + optional joining fee), which can
 * differ from the plan's own price, so it's collected separately here
 * rather than reusing `priceRupees` (the membership's own agreed price).
 */
export async function sellMembershipWithPayment(
  _prev: SellMembershipWithPaymentState,
  formData: FormData,
): Promise<SellMembershipWithPaymentState> {
  const parsed = sellWithPaymentSchema.safeParse({
    memberId: formData.get("memberId"),
    planId: formData.get("planId"),
    startDate: formData.get("startDate"),
    priceRupees: formData.get("priceRupees"),
    priceOverrideReason: formData.get("priceOverrideReason"),
    planName: formData.get("planName"),
    durationDays: formData.get("durationDays"),
    trainerId: formData.get("trainerId"),
    paymentMethod: formData.get("paymentMethod"),
    paymentReference: formData.get("paymentReference"),
    paymentIdempotencyKey: formData.get("paymentIdempotencyKey"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  // Mirrors subscriptions_insert/payments_insert RLS (both is_owner_or_staff)
  // — this combines sellMembershipCore and recordPaymentCore, and a trainer
  // may write to neither (trainer-roles audit #6). members/actions.ts and
  // subscriptions/actions.ts already check this explicitly for every other
  // write; this combined action relied on RLS alone.
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can sell a membership or record a payment." };
  }
  if (parsed.data.paymentMethod && !canRecordPayments(ctx)) {
    return { error: "You don't have permission to record payments." };
  }
  const supabase = await createClient();

  const sellResult = await sellMembershipCore(supabase, ctx, {
    memberId: parsed.data.memberId,
    planId: parsed.data.planId || null,
    startDate: parsed.data.startDate,
    priceRupees: parsed.data.priceRupees,
    priceOverrideReason: parsed.data.priceOverrideReason ?? null,
    planName: parsed.data.planName ?? null,
    durationDays: parsed.data.durationDays ?? null,
    trainerId: parsed.data.trainerId || null,
    // The Add-Member wizard sells to a member it has just created a moment
    // earlier, so there is no prior term this could possibly cancel and
    // nothing to confirm. Asserted rather than assumed: if a term somehow
    // did overlap, the guard below turns it into a visible error instead of
    // silently destroying it.
    confirmSupersede: false,
  });

  if (sellResult.error !== null) {
    return { error: sellResult.error };
  }

  if (sellResult.needsConfirmation) {
    // Should be unreachable for a brand-new member. If it ever fires, the
    // member already had a membership and this flow has no UI to confirm
    // cancelling it — so stop rather than destroy a paid term unsighted.
    return {
      error:
        "This member already has a membership covering that period. Open their profile to change or renew it.",
    };
  }

  let paymentRecorded = false;
  if (parsed.data.paymentMethod) {
    const amountRupees = formData.get("amountRupees");
    const paymentResult = await recordPaymentCore(supabase, ctx, {
      memberId: parsed.data.memberId,
      subscriptionId: sellResult.subscriptionId,
      amountRupees: typeof amountRupees === "string" && amountRupees ? amountRupees : parsed.data.priceRupees,
      method: parsed.data.paymentMethod,
      reference: parsed.data.paymentReference ?? null,
      // The Add-Member wizard has just created this member and sold them a
      // membership in the same flow, so there is no earlier payment for them
      // that a duplicate check could match. Skipping it also keeps the
      // wizard's single "Done" step from needing a confirmation branch it has
      // no UI for.
      confirmDuplicate: true,
      idempotencyKey: parsed.data.paymentIdempotencyKey,
    });

    if (paymentResult.error) {
      // The membership itself was sold successfully — don't lose that
      // progress over a payment-recording failure; surface it so the
      // wizard can let the owner record the payment separately instead.
      return {
        error: `Membership sold, but the payment couldn't be recorded: ${paymentResult.error}`,
        subscriptionId: sellResult.subscriptionId,
        endDate: sellResult.endDate,
        paymentRecorded: false,
      };
    }
    paymentRecorded = true;
  }

  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard");

  return { error: null, subscriptionId: sellResult.subscriptionId, endDate: sellResult.endDate, paymentRecorded };
}
