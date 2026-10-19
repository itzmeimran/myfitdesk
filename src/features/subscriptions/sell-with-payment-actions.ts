"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { sellMembershipCore } from "@/features/subscriptions/sell-membership-core";
import { PAYMENT_METHODS } from "@/features/payments/record-payment-core";
import { recordPaymentEffects } from "@/features/payments/record-payment-effects";
import { MAX, RANGE, lineField, moneyInputField } from "@/core/validation/limits";
import { canRecordPayments } from "@/core/auth/permissions";
import { billingWriteError } from "@/core/auth/billing-guard";
import { formatMinor, toMinorUnits } from "@/core/money/format";
import { createNotification } from "@/features/notifications/create-notification";
import { isAcceptableAmountMinor } from "@/core/validation/limits";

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
    paymentMethod: z.enum(PAYMENT_METHODS, { error: "Choose a payment method." }),
    paymentReference: lineField(MAX.line).nullish(),
    amountRupees: z.string().nullish(),
    paymentIdempotencyKey: z.string().uuid(),
  })
  .superRefine((val, ctx) => {
    // Reject an incomplete payment before selling a membership. A missing
    // amount must never silently fall back to the membership price.
    const amount = toMinorUnits(val.amountRupees ?? "");
    if (amount === null || amount <= 0 || !isAcceptableAmountMinor(amount)) {
      ctx.addIssue({ code: "custom", path: ["amountRupees"], message: "Enter a valid payment amount greater than zero." });
    }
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
 * Saves a paid membership and its payment in one transaction behind one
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
    amountRupees: formData.get("amountRupees"),
    paymentIdempotencyKey: formData.get("paymentIdempotencyKey"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  // Mirrors subscriptions_insert/payments_insert RLS (both is_owner_or_staff)
  // — this combines sellMembershipCore and recordPaymentCore, and a trainer
  // may write to neither (trainer-roles audit #6). members/actions.ts and
  // subscriptions/actions.ts already check this explicitly for every other
  // write; this combined action relied on RLS alone.
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can sell a membership or record a payment." };
  }
  if (!canRecordPayments(ctx)) {
    return { error: "You don't have permission to record payments." };
  }
  const supabase = await createClient();
  // Set by the Add-Member form, which held back createMember's own "New member
  // added" row. This sale then writes the one notification for the whole
  // enrolment (member + membership + payment) instead of three.
  const announceNewMember = formData.get("announceNewMember") === "1";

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
    suppressNotification: announceNewMember,
    collectedPayment: {
      amountMinor: toMinorUnits(parsed.data.amountRupees!)!,
      method: parsed.data.paymentMethod,
      reference: parsed.data.paymentReference?.trim() || null,
      idempotencyKey: parsed.data.paymentIdempotencyKey,
    },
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

  const paymentRecorded = !!sellResult.paymentId;
  if (sellResult.paymentId && !sellResult.replayed) {
    await recordPaymentEffects(supabase, ctx, {
      paymentId: sellResult.paymentId,
      branchId: sellResult.branchId,
      amountMinor: toMinorUnits(parsed.data.amountRupees!)!,
      currency: sellResult.currency,
      // The membership sale above is this action's notification (or the
      // combined new-member one below); a second "Payment recorded" row would
      // be a second badge count and a second push for the same moment.
      skipNotification: true,
    });
  }

  if (announceNewMember && !sellResult.replayed) {
    const { data: member } = await supabase
      .from("members")
      .select("first_name, last_name")
      .eq("organization_id", ctx.organization.id)
      .eq("id", parsed.data.memberId)
      .maybeSingle();
    const memberName = member ? [member.first_name, member.last_name].filter(Boolean).join(" ") : "";
    await createNotification(supabase, {
      organizationId: ctx.organization.id,
      branchId: sellResult.branchId,
      type: "member_added",
      title: "New member added",
      description: `${memberName || "New member"} · ${sellResult.planNameSnapshot} — ${formatMinor(sellResult.agreedPriceMinor, sellResult.currency)}`,
      entityType: "member",
      entityId: parsed.data.memberId,
      createdBy: ctx.userId,
    });
  }

  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard");

  return { error: null, subscriptionId: sellResult.subscriptionId, endDate: sellResult.endDate, paymentRecorded };
}
