import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/core/auth/get-session-context";
import type { Database } from "@/core/db/database.types";
import { todayIsoInTimeZone } from "@/core/membership/status";
import type { RenewalBasis } from "@/core/membership/renewal";
import {
  resolveMemberRenewalPlacement,
  FROZEN_ANCHOR_MESSAGE,
} from "@/features/subscriptions/renewal-placement";
import {
  sellMembershipCore,
  type SellMembershipResult,
  type SupersededTerm,
} from "@/features/subscriptions/sell-membership-core";

/**
 * How a new term is placed relative to whatever the member already holds.
 *
 *   - `chain`  — the default, and the whole point of this module. The term
 *     starts the day AFTER the member's last owned day, so paying again
 *     never destroys days already paid for. With nothing live and nothing
 *     booked it degrades to a fresh term from `requestedStartDate`.
 *   - `now`    — deliberately start today and cancel whatever overlaps.
 *     This is the "switch now" half of the change-plan decision, and it
 *     goes through sellMembershipCore's existing supersede machinery so the
 *     owner is shown exactly which days and money are being written off
 *     before anything is cancelled.
 */
export type RenewalMode = "chain" | "now";

export type RenewMembershipInput = {
  memberId: string;
  planId: string | null;
  /** Custom membership only — ignored when planId is set. */
  planName: string | null;
  durationDays: string | null;
  priceRupees: string;
  priceOverrideReason: string | null;
  trainerId: string | null;
  mode: RenewalMode;
  /** Where a *fresh* term should begin — the payment date in practice.
   * Ignored while chaining, because an extension cannot begin in the middle
   * of a term the member has already paid for. */
  requestedStartDate?: string | null;
  /** Only consulted in `now` mode; chaining never overlaps by construction. */
  confirmSupersede: boolean;
};

export type RenewMembershipResult =
  | { error: string; needsConfirmation?: undefined; subscriptionId?: undefined }
  | { error: null; needsConfirmation: SupersededTerm[]; subscriptionId?: undefined }
  | {
      error: null;
      needsConfirmation?: undefined;
      subscriptionId: string;
      startDate: string;
      endDate: string;
      basis: RenewalBasis;
      agreedPriceMinor: number;
      currency: string;
      planNameSnapshot: string;
      /** Terms a `now` renewal cancelled — see SellMembershipResult. */
      supersededTerms: { id: string; priorStatus: "active" | "frozen" | "expired" | "cancelled" }[];
    };

/**
 * Buy a member another term.
 *
 * This exists because there was previously no renewal path in this app at
 * all: the only way to create a term was the sell/change-plan form, which
 * defaults to starting today, so renewing a member on the 7th of a month
 * running to the 30th cancelled the live term and silently burned 23 paid
 * days.
 *
 * The placement decision is made *here*, on the server, from the member's
 * real terms — never from a start date the client supplied. A caller can
 * ask where a fresh term should begin (the payment date), but it cannot
 * talk this function into overlapping a term the member already owns.
 *
 * Everything after the placement is delegated to `sellMembershipCore`:
 * branch resolution, plan snapshotting, currency, the supersede warning and
 * its restore-on-failure compensation are all already correct there, and a
 * second copy of them is exactly the kind of drift this codebase keeps
 * paying for.
 */
export async function renewMembershipCore(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  input: RenewMembershipInput,
): Promise<RenewMembershipResult> {
  const timeZone = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;
  const todayIso = todayIsoInTimeZone(timeZone);

  let startDate: string;
  let basis: RenewalBasis;

  if (input.mode === "now") {
    // Explicitly starting today over the top of a live term. Placement is
    // not consulted — that is the entire meaning of this mode — and
    // sellMembershipCore's supersede path does the rest.
    startDate = input.requestedStartDate || todayIso;
    basis = "fresh";
  } else {
    // Chaining has to happen within the SAME group as the plan being
    // renewed — a member with a live Zumba term and a live Main Gym term
    // must never have a Main Gym renewal chained onto Zumba's end date just
    // because it happens to run later. Resolved once here, the same way
    // sellMembershipCore resolves it for the sale itself, so the two can't
    // disagree about which group this renewal belongs to.
    const groupId = await resolveTargetGroupId(supabase, ctx.organization.id, input.memberId, input.planId);

    const { placement, blockedByFrozenTerm } = await resolveMemberRenewalPlacement(
      supabase,
      ctx.organization.id,
      input.memberId,
      todayIso,
      input.requestedStartDate ?? todayIso,
      groupId,
    );

    // A frozen term's end_date moves forward by however long it stays
    // frozen (see unfreezeSubscription), so a term queued behind one would
    // be wrong the moment it is unfrozen — and would then collide with it.
    // Refuse rather than book something that is going to break.
    if (blockedByFrozenTerm) {
      return { error: FROZEN_ANCHOR_MESSAGE };
    }

    startDate = placement.startDate;
    basis = placement.basis;
  }

  const result: SellMembershipResult = await sellMembershipCore(supabase, ctx, {
    memberId: input.memberId,
    planId: input.planId,
    startDate,
    priceRupees: input.priceRupees,
    priceOverrideReason: input.priceOverrideReason,
    planName: input.planName,
    durationDays: input.durationDays,
    trainerId: input.trainerId,
    // Chaining cannot overlap anything, so this flag only ever matters in
    // `now` mode. Passing it through unconditionally keeps the "the server
    // refuses to cancel a live term unsighted" guarantee intact either way.
    confirmSupersede: input.mode === "now" ? input.confirmSupersede : false,
    preserveFreeze: true,
  });

  // `!== null` rather than a truthiness check: `error` is the discriminant
  // of SellMembershipResult's union, and only an explicit null test narrows
  // the failure variant away.
  if (result.error !== null) return { error: result.error };
  if (result.needsConfirmation !== undefined) {
    return { error: null, needsConfirmation: result.needsConfirmation };
  }

  return {
    error: null,
    subscriptionId: result.subscriptionId,
    startDate,
    endDate: result.endDate,
    basis,
    agreedPriceMinor: result.agreedPriceMinor,
    currency: result.currency,
    planNameSnapshot: result.planNameSnapshot,
    supersededTerms: result.supersededTerms,
  };
}

/**
 * The group a renewal for this member/plan belongs to — a plan's own
 * group_id, or (custom membership, no plan) the member's own branch's gym
 * default group. Mirrors the same resolution sellMembershipCore does for
 * the sale itself, kept here rather than shared outright since the two call
 * sites need it at different points in an otherwise different sequence of
 * lookups. Never throws: a lookup failure resolves to `null`, which makes
 * resolveMemberRenewalPlacement fall back to its pre-Groups, member-wide
 * behaviour rather than blocking a renewal over a group that couldn't be
 * resolved for some unrelated reason.
 */
export async function resolveTargetGroupId(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
  planId: string | null,
): Promise<string | null> {
  if (planId) {
    const { data: plan } = await supabase
      .from("membership_plans")
      .select("group_id")
      .eq("organization_id", organizationId)
      .eq("id", planId)
      .maybeSingle();
    if (plan?.group_id) return plan.group_id;
  }

  const { data: member } = await supabase
    .from("members")
    .select("branch_id")
    .eq("organization_id", organizationId)
    .eq("id", memberId)
    .maybeSingle();
  if (!member) return null;

  const { data: branch } = await supabase
    .from("branches")
    .select("gym_id")
    .eq("organization_id", organizationId)
    .eq("id", member.branch_id)
    .maybeSingle();
  if (!branch) return null;

  const { data: groupId } = await supabase.rpc("resolve_plan_group_id", {
    p_organization_id: organizationId,
    p_gym_id: branch.gym_id,
    p_group_id: null,
  });
  return (groupId as string | null) ?? null;
}
