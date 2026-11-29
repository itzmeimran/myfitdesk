import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { toMinorUnits } from "@/core/money/format";
import { termEndDate } from "@/core/membership/renewal";
import { findFollowedTermEnd, FROZEN_ANCHOR_MESSAGE } from "@/features/subscriptions/renewal-placement";
import { daysBetweenIso, todayIsoInTimeZone } from "@/core/membership/status";
import { AMOUNT_OUT_OF_RANGE, isAcceptableAmountMinor } from "@/core/validation/limits";
import { isMissingFunctionError } from "@/core/db/missing-table";
import { recordMembershipCreated } from "@/features/subscriptions/membership-created-effects";
import { signalMemberDoorDevices } from "@/features/smart-access/signal-member-door-devices";
import { resolveCarriedOverTrainerId } from "@/features/subscriptions/trainer-carry-over";
import type { PaymentMethod } from "@/features/payments/record-payment-core";

type CollectedPayment = {
  amountMinor: number;
  method: PaymentMethod;
  reference: string | null;
  idempotencyKey: string;
};

export type SellMembershipInput = {
  memberId: string;
  planId: string | null;
  startDate: string;
  priceRupees: string;
  priceOverrideReason: string | null;
  planName: string | null;
  durationDays: string | null;
  trainerId: string | null;
  /** Explicit acknowledgement that any overlapping term(s) will be cancelled.
   * Selling over a live membership destroys whatever is left of it — with no
   * proration, no credit and no way back — and the buttons that reach here
   * say "Extend", "Renew" and "Change plan", none of which imply that. So the
   * server refuses to do it unsighted: the first call comes back with
   * `needsConfirmation` describing exactly what would be lost, and only a
   * second call carrying this flag goes through. Required rather than
   * defaulted, so a new call site has to decide deliberately. */
  confirmSupersede: boolean;
  preserveFreeze?: boolean;
  /** Save the initial payment and membership in one database transaction. */
  collectedPayment?: CollectedPayment;
  /** The caller writes its own single notification for this action, so the
   * usual "Membership sold" row is skipped. */
  suppressNotification?: boolean;
};

/** A term that selling this membership would cancel outright. Every field is
 * read off the row — nothing is estimated, and no refund figure is invented,
 * because this schema has no proration concept to derive one from. */
export type SupersededTerm = {
  id: string;
  planName: string;
  startDate: string;
  endDate: string;
  /** Whole days from today to end_date. Negative would mean already lapsed,
   * but a lapsed term can't overlap a new one starting today. */
  daysRemaining: number;
  amountPaidMinor: number;
  currency: string;
  frozen: boolean;
};

export type SellMembershipResult =
  | { error: string; needsConfirmation?: undefined; subscriptionId?: undefined; endDate?: undefined }
  /** Nothing was written. The caller must show these terms to the user and
   * re-submit with `confirmSupersede: true` if they still want to proceed. */
  | { error: null; needsConfirmation: SupersededTerm[]; subscriptionId?: undefined; endDate?: undefined }
  | {
      error: null;
      needsConfirmation?: undefined;
      subscriptionId: string;
      endDate: string;
      agreedPriceMinor: number;
      currency: string;
      planNameSnapshot: string;
      branchId: string;
      paymentId?: string;
      replayed?: boolean;
      /** Terms this sale cancelled, with the status each one had, so a caller
       * that goes on to fail (the payment insert behind a renewal) can put
       * them back. Empty when nothing was superseded. */
      supersededTerms: { id: string; priorStatus: "active" | "frozen" | "expired" | "cancelled" }[];
    };

/**
 * The actual "sell/change/extend a membership" logic, shared by the
 * standalone `sellMembership` action and the combined
 * `sellMembershipWithPayment` action (Add-Member wizard) so the wizard
 * doesn't have to pay for `getSessionContext()` twice to do one sale.
 */
export async function sellMembershipCore(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  input: SellMembershipInput,
): Promise<SellMembershipResult> {
  const agreedPriceMinor = toMinorUnits(input.priceRupees);
  if (agreedPriceMinor === null || agreedPriceMinor < 0) {
    return { error: "That doesn't look like a valid price." };
  }
  if (!isAcceptableAmountMinor(agreedPriceMinor)) {
    return { error: AMOUNT_OUT_OF_RANGE };
  }
  if (input.collectedPayment && (!isAcceptableAmountMinor(input.collectedPayment.amountMinor) || input.collectedPayment.amountMinor <= 0)) {
    return { error: "Enter a valid payment amount greater than zero." };
  }

  // Always file the term under the *member's own* branch, not whichever
  // branch happens to be selected in the caller's `?branch=` scope — a
  // member detail page reached via a stale link, a bookmark, or another
  // screen's branch context (the viewer's current branch and the member's
  // home branch can legitimately differ) would otherwise silently sell a
  // membership that vanishes from the member's own branch view and shows
  // up as revenue on the wrong one. RLS (members_select) already limits
  // this to a branch the caller can actually see.
  // The member, the plan and the "was this payment already recorded?" check
  // don't depend on each other, so they go out together: three sequential
  // round trips become one. Each result is still checked in the original
  // order below, so the same error wins when more than one lookup fails.
  const [memberResult, planResult, previousPaymentResult] = await Promise.all([
    supabase
      .from("members")
      .select("branch_id")
      .eq("organization_id", ctx.organization.id)
      .eq("id", input.memberId)
      .is("deleted_at", null)
      .maybeSingle(),
    input.planId
      ? supabase
          .from("membership_plans")
          .select("*")
          .eq("organization_id", ctx.organization.id)
          .eq("id", input.planId)
          .eq("status", "active")
          .maybeSingle()
      : null,
    input.collectedPayment
      ? supabase
          .from("payments")
          .select("subscription_id")
          .eq("organization_id", ctx.organization.id)
          .eq("idempotency_key", input.collectedPayment.idempotencyKey)
          .maybeSingle()
      : null,
  ]);
  const { data: member, error: memberError } = memberResult;

  if (memberError || !member) {
    return { error: "Couldn't find this member." };
  }
  const branchId = member.branch_id;

  // Needed for a fully-custom membership (no plan) below — a plan already
  // carries its own currency snapshot — and, via gym_id, to resolve which
  // group's "General" default this sale falls into when no group is
  // implied by a plan. Fetched unconditionally here so the "member not
  // found" and "branch not found" errors both surface before any plan
  // lookup, same ordering as before this branch fix (custom currency
  // previously defaulted to organizations.default_currency, ignoring the
  // branch's own currency).
  const { data: branch, error: branchError } = await supabase
    .from("branches")
    .select("currency, gym_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", branchId)
    .maybeSingle();
  if (branchError || !branch) {
    return { error: "Couldn't find this member's branch." };
  }

  let planNameSnapshot: string;
  let listPriceMinor: number;
  let currency: string;
  let termDurationDays: number;
  let priceOverrideReason: string | null = null;
  let groupIdFromPlan: string | null = null;

  if (input.planId) {
    const plan = planResult?.data ?? null;
    const planError = planResult?.error ?? null;

    if (planError || !plan) {
      return { error: "That plan couldn't be found — it may have been archived." };
    }

    planNameSnapshot = plan.name;
    listPriceMinor = plan.list_price_minor;
    currency = plan.currency;
    termDurationDays = plan.duration_days;
    groupIdFromPlan = plan.group_id;

    if (agreedPriceMinor !== listPriceMinor) {
      // A reason is a nice-to-have for the record, not a requirement — an
      // empty/omitted one is saved as null rather than blocking the sale.
      priceOverrideReason = input.priceOverrideReason?.trim() || null;
    }
  } else {
    termDurationDays = Number(input.durationDays);
    planNameSnapshot = input.planName!.trim();
    listPriceMinor = agreedPriceMinor;
    currency = branch.currency;
  }

  // Which group this sale belongs to — a plan's own group, or (for a fully
  // custom membership) the gym's "General" default, created on demand if
  // this is the very first sale that ever needed it (migration 0067). This
  // is what scopes the overlap check below: a plan from a DIFFERENT group
  // than whatever the member already holds is never treated as something
  // to supersede — that's the entire "hold Main Gym and Zumba at once"
  // unlock Groups exists for.
  const { data: resolvedGroupId, error: groupError } = await supabase.rpc("resolve_plan_group_id", {
    p_organization_id: ctx.organization.id,
    p_gym_id: branch.gym_id,
    p_group_id: groupIdFromPlan,
  });
  if (groupError || !resolvedGroupId) {
    return { error: "Couldn't resolve this plan's group." };
  }
  const groupId = resolvedGroupId as string;

  // Cut-to-cut: a month plan bought on 15 Mar ends 15 Apr, and a renewal that
  // follows straight on chains off that end date so it doesn't drift.
  const followedEnd = await findFollowedTermEnd(
    supabase,
    ctx.organization.id,
    input.memberId,
    groupId,
    input.startDate,
  );
  const endDate = termEndDate(input.startDate, termDurationDays, followedEnd);

  // A new sale can legitimately overlap MORE THAN ONE existing term IN THE
  // SAME GROUP. The exclusion constraint only stops two live terms in the
  // same group overlapping each other, so a member with a current term plus
  // a renewal booked to follow it holds two non-overlapping rows that a
  // single new date range can span. This used `.maybeSingle()`, which
  // errors on a second row — so any member who had renewed early (the app's
  // own "Expiring this week -> Renew" flow produces exactly that state)
  // could not have their plan changed at all, and got a raw PostgREST
  // string back: "JSON object requested, multiple (or no) rows returned".
  const { data: overlapping, error: existingError } = await supabase
    .from("member_subscriptions")
    .select("id, status, plan_name_snapshot, start_date, end_date, agreed_price_minor, currency")
    .eq("organization_id", ctx.organization.id)
    .eq("member_id", input.memberId)
    .eq("group_id", groupId)
    .in("status", ["active", "frozen"])
    .is("deleted_at", null)
    .lte("start_date", endDate)
    .gte("end_date", input.startDate);

  if (existingError) {
    return { error: `Couldn't check the current membership: ${existingError.message}` };
  }

  // A retry after a committed response was lost must reach the atomic RPC,
  // which validates the complete request before returning the same receipt.
  let recordedSubscriptionId: string | null = null;
  if (input.collectedPayment) {
    if (previousPaymentResult?.error) return { error: "Couldn't check whether this payment was already recorded. Please try again." };
    recordedSubscriptionId = previousPaymentResult?.data?.subscription_id ?? null;
  }
  const superseded = (overlapping ?? []).filter((term) => term.id !== recordedSubscriptionId);
  if (input.preserveFreeze && superseded.some((term) => term.status === "frozen")) {
    return { error: FROZEN_ANCHOR_MESSAGE };
  }

  // Stop and describe what would be lost, unless the caller has already been
  // shown it and said yes. Nothing has been written at this point.
  //
  // Not asked when nothing would actually be lost: a term whose last day is
  // today has no unused days left, and the new term starts today, so ending
  // it a few hours early costs the member nothing. (A frozen term is always
  // asked about — its end date moves when it resumes, so "ends today" is not
  // the whole story.) Asking anyway produced "0 days remaining" dialogs.
  const todayIso = todayIsoInTimeZone(ctx.currentBranch?.timezone ?? ctx.organization.default_timezone);
  const losesSomething = superseded.some(
    (term) => term.status === "frozen" || daysBetweenIso(todayIso, term.end_date) > 0,
  );
  if (superseded.length > 0 && losesSomething && !input.confirmSupersede) {
    return {
      error: null,
      needsConfirmation: superseded.map((s) => ({
        id: s.id,
        planName: s.plan_name_snapshot,
        startDate: s.start_date,
        endDate: s.end_date,
        daysRemaining: Math.max(0, daysBetweenIso(todayIso, s.end_date)),
        amountPaidMinor: s.agreed_price_minor,
        currency: s.currency,
        frozen: s.status === "frozen",
      })),
    };
  }

  // Renewals and plan changes never have a trainer to pass (only the
  // Add-member form picks one), so left alone every new term would drop the
  // member's trainer. An explicit choice always wins; otherwise keep the one
  // this member already has in this group. Skipped for the initial sale
  // (`collectedPayment`), where there is no history to inherit from. Read
  // BEFORE the write so a "switch now" still sees the term it cancels.
  const trainerId =
    input.trainerId ??
    (input.collectedPayment
      ? null
      : await resolveCarriedOverTrainerId(supabase, {
          organizationId: ctx.organization.id,
          memberId: input.memberId,
          groupId,
          branchId,
        }));

  const supersededIds = superseded.map((s) => s.id);
  // Read BEFORE the write: this is what a caller needs to put each term back
  // if something later fails, and it must be the status the term had, not
  // whatever it holds once this sale has cancelled it.
  const supersededTerms = superseded.map((s) => ({ id: s.id, priorStatus: s.status }));
  const write = await writeMembershipAtomically(supabase, {
    organizationId: ctx.organization.id,
    memberId: input.memberId,
    branchId,
    planId: input.planId || null,
    planNameSnapshot,
    startDate: input.startDate,
    endDate,
    agreedPriceMinor,
    listPriceMinor,
    currency,
    priceOverrideReason,
    trainerId,
    groupId,
    supersededIds,
    preserveFreeze: input.preserveFreeze,
    supersededPriorStatus: superseded.map((s) => s.status),
    collectedPayment: input.collectedPayment,
  });

  if (write.error !== null) {
    return { error: write.error };
  }

  // The subscription trigger has already queued the new device window in the
  // committed write. Wake its held poll now instead of waiting for pg_net.
  // Runs after the response is sent: it only nudges the door relay to poll
  // sooner (and swallows its own errors), so the person at the desk need not
  // wait for it.
  if (!write.replayed) after(() => signalMemberDoorDevices(supabase, ctx.organization.id, input.memberId));

  if (!write.replayed) await recordMembershipCreated(supabase, {
    organizationId: ctx.organization.id,
    gymName: ctx.organization.name,
    branchId,
    memberId: input.memberId,
    subscriptionId: write.subscriptionId,
    planName: planNameSnapshot,
    startDate: input.startDate,
    endDate,
    amountMinor: agreedPriceMinor,
    currency,
    notificationTitle: superseded.length > 0 ? "Membership changed" : "Membership sold",
    createdBy: ctx.userId,
    skipNotification: input.suppressNotification,
    organization: ctx.organization,
  });

  return {
    error: null,
    subscriptionId: write.subscriptionId,
    endDate,
    agreedPriceMinor,
    currency,
    planNameSnapshot,
    branchId,
    paymentId: write.paymentId,
    replayed: write.replayed,
    supersededTerms,
  };
}

type AtomicWriteInput = {
  organizationId: string;
  memberId: string;
  branchId: string;
  planId: string | null;
  planNameSnapshot: string;
  startDate: string;
  endDate: string;
  agreedPriceMinor: number;
  listPriceMinor: number;
  currency: string;
  priceOverrideReason: string | null;
  trainerId: string | null;
  groupId: string;
  supersededIds: string[];
  preserveFreeze?: boolean;
  /** Parallel to `supersededIds` — each term's status before this call, only
   * used by the pre-`0056` fallback path's manual restore-on-failure. */
  supersededPriorStatus: ("active" | "frozen" | "expired" | "cancelled")[];
  collectedPayment?: CollectedPayment;
};

type AtomicWriteResult = { error: null; subscriptionId: string; paymentId?: string; replayed?: boolean } | { error: string; subscriptionId?: undefined };

/**
 * The actual "cancel what's superseded, insert the new term" write — audit
 * finding M-18's remaining half. Cancel-then-insert used to be two separate
 * RLS-client calls with manual restore-on-failure compensation: correct for
 * an insert that fails cleanly, but not atomic — a crash or connection drop
 * between the two calls left a member with every overlapping term cancelled
 * and no replacement, with no code left running to fix it.
 *
 * `sell_membership_write` (migration `0056`) does both in one `SECURITY
 * DEFINER` function call. Postgres runs everything a function does inside
 * the single statement that invokes it, so an unhandled exception from the
 * INSERT (`no_overlapping_terms`, the price-override check, ...) rolls back
 * the UPDATE that already ran in the same call — no explicit transaction
 * needed, and no window for a crash to land between the two.
 */
async function writeMembershipAtomically(
  supabase: SupabaseClient<Database>,
  input: AtomicWriteInput,
): Promise<AtomicWriteResult> {
  const args = {
    p_organization_id: input.organizationId,
    p_member_id: input.memberId,
    p_branch_id: input.branchId,
    p_plan_id: input.planId,
    p_plan_name_snapshot: input.planNameSnapshot,
    p_start_date: input.startDate,
    p_end_date: input.endDate,
    p_agreed_price_minor: input.agreedPriceMinor,
    p_list_price_minor: input.listPriceMinor,
    p_currency: input.currency,
    p_price_override_reason: input.priceOverrideReason,
    p_trainer_id: input.trainerId,
    p_group_id: input.groupId,
    p_superseded_ids: input.supersededIds,
  };

  if (input.collectedPayment) {
    const { data, error } = await supabase.rpc("sell_membership_with_payment_write", {
      ...args,
      p_payment_amount_minor: input.collectedPayment.amountMinor,
      p_payment_method: input.collectedPayment.method,
      p_payment_reference: input.collectedPayment.reference,
      p_payment_idempotency_key: input.collectedPayment.idempotencyKey,
    });
    if (error || !data?.subscription_id || !data?.payment_id) {
      // Never fall back to separate writes: a missing migration must fail
      // before leaving a membership without its requested payment.
      // Surface the database's own reason: this used to be a bare catch-all
      // that made a real failure (a rejected retry key, a missing column)
      // indistinguishable from a transient one.
      const reason = error ? ` (${[error.code, error.message].filter(Boolean).join(": ")})` : "";
      console.error("sell_membership_with_payment_write failed", error);
      return { error: `Couldn't save the membership and payment together${reason}. Please try again or contact support.` };
    }
    return { error: null, subscriptionId: data.subscription_id, paymentId: data.payment_id, replayed: data.replayed };
  }

  const guardedRenewal = input.preserveFreeze && input.supersededIds.length > 0;
  const { data, error } = await supabase.rpc(guardedRenewal ? "renew_overlapping_membership" : "sell_membership_write", args);

  if (!error) {
    return { error: null, subscriptionId: data };
  }

  if (guardedRenewal && error.code === "55000") return { error: FROZEN_ANCHOR_MESSAGE };
  if (!guardedRenewal && isMissingFunctionError(error)) {
    // Migration 0056 hasn't been applied to this deployment yet — degrade to
    // the pre-atomic two-step path rather than failing every sale outright.
    return writeMembershipFallback(supabase, input);
  }

  if (error.code === "23P01") {
    return { error: "This member already has an active membership covering this period." };
  }
  if (error.code === "23514") {
    return { error: "The price is different from the plan price — add a reason." };
  }
  if (error.code === "P0002") {
    return { error: "This member's membership changed since it was last checked — please try again." };
  }
  if (error.code === "42501") {
    return { error: "You don't have permission to sell a membership for this member." };
  }
  return { error: `Couldn't sell this membership: ${error.message}` };
}

/**
 * Pre-`0056` behaviour, preserved only as the fallback for a deployment that
 * hasn't applied that migration yet. Not atomic — see the doc comment above.
 */
async function writeMembershipFallback(
  supabase: SupabaseClient<Database>,
  input: AtomicWriteInput,
): Promise<AtomicWriteResult> {
  if (input.supersededIds.length > 0) {
    const { error: supersedeError } = await supabase
      .from("member_subscriptions")
      .update({ status: "cancelled" })
      .in("id", input.supersededIds);
    if (supersedeError) {
      return { error: `Couldn't update the current membership: ${supersedeError.message}` };
    }
  }

  const { data, error } = await supabase
    .from("member_subscriptions")
    .insert({
      organization_id: input.organizationId,
      member_id: input.memberId,
      branch_id: input.branchId,
      plan_id: input.planId,
      plan_name_snapshot: input.planNameSnapshot,
      start_date: input.startDate,
      end_date: input.endDate,
      agreed_price_minor: input.agreedPriceMinor,
      list_price_minor: input.listPriceMinor,
      currency: input.currency,
      price_override_reason: input.priceOverrideReason,
      group_id: input.groupId,
      ...(input.trainerId ? { trainer_id: input.trainerId } : {}),
    })
    .select("id")
    .single();

  if (error) {
    const failedRestores: string[] = [];
    for (let i = 0; i < input.supersededIds.length; i++) {
      const { error: restoreError } = await supabase
        .from("member_subscriptions")
        .update({ status: input.supersededPriorStatus[i] })
        .eq("id", input.supersededIds[i]);
      if (restoreError) failedRestores.push(input.supersededIds[i]);
    }

    if (failedRestores.length > 0) {
      console.error(
        `sellMembership: could not restore superseded term(s) ${failedRestores.join(", ")} for member ${input.memberId}`,
      );
      return {
        error:
          "This membership couldn't be sold, and the member's previous membership couldn't be put back automatically. " +
          "Check their memberships before continuing — they may currently have none.",
      };
    }

    if (error.code === "23P01") {
      return { error: "This member already has an active membership covering this period." };
    }
    if (error.code === "23514") {
      return { error: "The price is different from the plan price — add a reason." };
    }
    return { error: `Couldn't sell this membership: ${error.message}` };
  }

  return { error: null, subscriptionId: data.id };
}
