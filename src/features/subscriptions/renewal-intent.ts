import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { toMinorUnits } from "@/core/money/format";
import { termEndDate } from "@/core/membership/renewal";
import { recordMembershipCreated } from "@/features/subscriptions/membership-created-effects";
import { resolveTargetGroupId } from "@/features/subscriptions/renew-membership-core";
import { findFollowedTermEnd } from "@/features/subscriptions/renewal-placement";
import { resolveCarriedOverTrainerId } from "@/features/subscriptions/trainer-carry-over";

/**
 * What a payment is buying, resolved to the snapshot that will be written
 * to the term — plan name, duration and price fixed at the moment the money
 * was taken, not re-read later.
 *
 * That matters because a UPI payment's term is created minutes or hours
 * after it is recorded: re-resolving the plan at confirmation time would
 * quietly apply a price or duration change made in between, or fail
 * outright on a plan archived in the meantime. The member bought what they
 * were shown.
 */
export type RenewalIntentSnapshot = {
  planId: string | null;
  planName: string;
  durationDays: number;
  priceMinor: number;
  /** Only meaningful for an immediately-created term — the intent columns
   * have nowhere to keep it (see the note in materialiseRenewalIntent). */
  priceOverrideReason: string | null;
};

export type RenewalIntentRequest = {
  planId: string | null;
  /** Custom membership only. */
  planName: string | null;
  durationDays: string | number | null;
  priceRupees: string;
  priceOverrideReason: string | null;
};

export async function resolveRenewalIntentSnapshot(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  request: RenewalIntentRequest,
): Promise<{ error: string; snapshot?: undefined } | { error: null; snapshot: RenewalIntentSnapshot }> {
  const priceMinor = toMinorUnits(request.priceRupees);
  if (priceMinor === null || priceMinor < 0) {
    return { error: "That doesn't look like a valid membership price." };
  }

  if (request.planId) {
    const { data: plan, error } = await supabase
      .from("membership_plans")
      .select("id, name, duration_days, list_price_minor")
      .eq("organization_id", ctx.organization.id)
      .eq("id", request.planId)
      .eq("status", "active")
      .maybeSingle();

    if (error || !plan) {
      return { error: "That plan couldn't be found — it may have been archived." };
    }

    return {
      error: null,
      snapshot: {
        planId: plan.id,
        planName: plan.name,
        durationDays: plan.duration_days,
        priceMinor,
        priceOverrideReason:
          priceMinor === plan.list_price_minor ? null : request.priceOverrideReason?.trim() || null,
      },
    };
  }

  const durationDays = Number(request.durationDays);
  const planName = request.planName?.trim();
  if (!planName) {
    return { error: "Name this membership." };
  }
  if (!Number.isInteger(durationDays) || durationDays <= 0) {
    return { error: "Enter how many days this membership runs for." };
  }

  return {
    error: null,
    snapshot: { planId: null, planName, durationDays, priceMinor, priceOverrideReason: null },
  };
}

export type MaterialiseRenewalIntentResult =
  /** This call created the term. */
  | { outcome: "created"; subscriptionId: string; planName: string; startDate: string; endDate: string }
  /** The payment isn't buying a membership — the overwhelmingly common case. */
  | { outcome: "none" }
  /** Someone (or something) else already created it. Not an error. */
  | { outcome: "already" }
  /** The term could not be created. The intent is deliberately left on the
   * payment row so an owner can still resolve it by hand — the money is
   * real either way, and silently dropping what it was for is worse than
   * surfacing a problem. */
  | { outcome: "failed"; message: string };

/**
 * Turn a confirmed payment's stored renewal intent into a real term.
 *
 * Called from `confirmPayment` (a legacy pending record) and from
 * `settleGatewayPayment` (a gateway webhook or Standard Checkout verify),
 * in both cases *after* the status-guarded UPDATE and only for a row that
 * call actually transitioned to `succeeded`. That ordering is what makes a
 * rejected or cancelled payment materialise nothing at all, which is the
 * whole reason the intent lives on the payment row rather than being
 * written as a term up front.
 *
 * Idempotent by two independent mechanisms: `subscription_id` is set in the
 * same UPDATE that clears the intent columns (so a second call finds
 * nothing to do), and `no_overlapping_terms` refuses a duplicate insert if
 * two calls genuinely race. The
 * `payments_renewal_intent_unmaterialised` check constraint is the backstop
 * under both.
 */
export async function materialiseRenewalIntent(
  supabase: SupabaseClient<Database>,
  input: {
    organizationId: string;
    gymName: string;
    paymentId: string;
    createdBy?: string | null;
    /** The caller writes its own "Payment confirmed" notification for this
     * same action, so the membership row would be a second count for it. */
    skipNotification?: boolean;
  },
): Promise<MaterialiseRenewalIntentResult> {
  const { data: payment } = await supabase
    .from("payments")
    .select(
      "id, member_id, branch_id, currency, status, subscription_id, renewal_plan_id, renewal_plan_name, renewal_duration_days, renewal_start_date, renewal_price_minor, renewal_group_id",
    )
    .eq("organization_id", input.organizationId)
    .eq("id", input.paymentId)
    .maybeSingle();

  if (!payment) return { outcome: "failed", message: "Payment not found." };
  if (payment.subscription_id) return { outcome: "already" };
  if (
    payment.renewal_plan_name === null ||
    payment.renewal_duration_days === null ||
    payment.renewal_start_date === null ||
    payment.renewal_price_minor === null
  ) {
    return { outcome: "none" };
  }
  // Only money that actually landed buys a membership. The callers already
  // guarantee this; re-checking here means a future call site cannot get it
  // wrong quietly.
  if (payment.status !== "succeeded") {
    return { outcome: "failed", message: "This payment hasn't succeeded, so nothing was created." };
  }

  const startDate = payment.renewal_start_date;
  const agreedPriceMinor = payment.renewal_price_minor;

  // Almost always already resolved at the moment the pending payment was
  // recorded (see recordPaymentCore). The fallback here only matters for a
  // payment that was parked before migration 0067 added renewal_group_id —
  // resolved the same way a fresh sale would be, from the member's own
  // branch's gym default, rather than leaving group_id with nothing to
  // insert (member_subscriptions.group_id is not null).
  let groupId = payment.renewal_group_id;
  if (!groupId) {
    groupId = await resolveTargetGroupId(
      supabase,
      input.organizationId,
      payment.member_id,
      payment.renewal_plan_id,
    );
    if (!groupId) {
      return {
        outcome: "failed",
        message: "The payment was recorded but its membership's group couldn't be resolved.",
      };
    }
  }

  // Same cut-to-cut rule as the reservation this term was previewed with. If
  // it chains behind a term that already exists, use that end date; behind
  // another still-pending reservation it falls back to the start date, at
  // worst a day out until that one is confirmed.
  const followedEnd = await findFollowedTermEnd(
    supabase,
    input.organizationId,
    payment.member_id,
    groupId,
    startDate,
  );
  const endDate = termEndDate(startDate, payment.renewal_duration_days, followedEnd);

  // The plan's own list price, for the discount record — read without a
  // status filter, because an archived plan is still the correct source for
  // a term that was sold while it was active. Falling back to the agreed
  // price simply records "no discount", which is what an unresolvable plan
  // honestly means. (`price_override_needs_reason` was dropped in migration
  // 0035, so a differing list price needs no stored reason here — the
  // intent columns have nowhere to keep one.)
  let listPriceMinor = agreedPriceMinor;
  if (payment.renewal_plan_id) {
    const { data: plan } = await supabase
      .from("membership_plans")
      .select("list_price_minor")
      .eq("organization_id", input.organizationId)
      .eq("id", payment.renewal_plan_id)
      .maybeSingle();
    if (plan) listPriceMinor = plan.list_price_minor;
  }

  // The parked intent has no trainer column, and adding one would only copy
  // what the member's history already says: keep the trainer they have in this
  // group, as an immediate renewal does (see trainer-carry-over.ts).
  const trainerId = await resolveCarriedOverTrainerId(supabase, {
    organizationId: input.organizationId,
    memberId: payment.member_id,
    groupId,
    branchId: payment.branch_id,
  });

  const { data: created, error: insertError } = await supabase
    .from("member_subscriptions")
    .insert({
      organization_id: input.organizationId,
      member_id: payment.member_id,
      branch_id: payment.branch_id,
      plan_id: payment.renewal_plan_id,
      plan_name_snapshot: payment.renewal_plan_name,
      start_date: startDate,
      end_date: endDate,
      agreed_price_minor: agreedPriceMinor,
      list_price_minor: listPriceMinor,
      currency: payment.currency,
      group_id: groupId,
      trainer_id: trainerId,
    })
    .select("id")
    .single();

  if (insertError || !created) {
    if (insertError?.code === "23P01") {
      // Either a genuine race (another call materialised this same intent
      // an instant ago) or a real conflict (a term covering these days was
      // created by some other route while this payment sat pending). Those
      // need opposite answers, so ask the row which one happened.
      const { data: current } = await supabase
        .from("payments")
        .select("subscription_id")
        .eq("organization_id", input.organizationId)
        .eq("id", input.paymentId)
        .maybeSingle();
      if (current?.subscription_id) return { outcome: "already" };

      return {
        outcome: "failed",
        message:
          `This payment is for a ${payment.renewal_plan_name} membership running ${startDate} to ${endDate}, ` +
          "but the member already has a membership covering those days. The payment is recorded — " +
          "add or adjust the membership by hand.",
      };
    }
    return {
      outcome: "failed",
      message: `The payment was recorded but its membership couldn't be created: ${insertError?.message ?? "unknown error"}`,
    };
  }

  // One UPDATE: pointing the payment at its term and clearing the intent
  // have to happen together, or `payments_renewal_intent_unmaterialised`
  // (a payment may not both point at a term and still be waiting to make
  // one) rejects the write.
  const { error: linkError } = await supabase
    .from("payments")
    .update({
      subscription_id: created.id,
      renewal_plan_id: null,
      renewal_plan_name: null,
      renewal_duration_days: null,
      renewal_start_date: null,
      renewal_price_minor: null,
    })
    .eq("organization_id", input.organizationId)
    .eq("id", input.paymentId);

  if (linkError) {
    // Undo the term rather than leave a live intent that would create a
    // second identical one on the next confirmation attempt. Nothing can
    // reference it yet — the link that would have is exactly what failed.
    const { error: cleanupError } = await supabase
      .from("member_subscriptions")
      .delete()
      .eq("organization_id", input.organizationId)
      .eq("id", created.id);
    if (cleanupError) {
      console.error(
        `materialiseRenewalIntent: orphaned subscription ${created.id} for payment ${input.paymentId}: ${cleanupError.message}`,
      );
    }
    return {
      outcome: "failed",
      message: `The payment was recorded but its membership couldn't be linked: ${linkError.message}`,
    };
  }

  await recordMembershipCreated(supabase, {
    organizationId: input.organizationId,
    gymName: input.gymName,
    branchId: payment.branch_id,
    memberId: payment.member_id,
    subscriptionId: created.id,
    planName: payment.renewal_plan_name,
    startDate,
    endDate,
    amountMinor: agreedPriceMinor,
    currency: payment.currency,
    notificationTitle: "Membership renewed",
    createdBy: input.createdBy ?? null,
    skipNotification: input.skipNotification,
  });

  return {
    outcome: "created",
    subscriptionId: created.id,
    planName: payment.renewal_plan_name,
    startDate,
    endDate,
  };
}
