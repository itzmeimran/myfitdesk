import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { addDaysToIsoDate } from "@/core/dates/add-days";
import {
  resolveRenewalPlacement,
  termEndDate,
  type RenewalPlacement,
} from "@/core/membership/renewal";
import { listSubscriptionsForMember, type SubscriptionRow } from "@/features/subscriptions/queries";

/**
 * A term a pending payment has already bought but not yet created.
 *
 * A legacy/gateway payment can land `pending_confirmation` and its membership is held on
 * the payment row as an intent until the money is confirmed (migration
 * 0043). Those days are spoken for even though no `member_subscriptions`
 * row exists yet, so every placement decision has to count them: without
 * this, two UPI renewals taken minutes apart would both chain from the same
 * end date, and the second would be rejected by `no_overlapping_terms` at
 * confirmation time — after the money had already been taken.
 *
 * Shaped like a term (`status`/`start_date`/`end_date`) so it can be fed
 * straight into the same pure resolver real terms go through.
 */
export type ReservedTerm = {
  id: string;
  status: "active";
  start_date: string;
  end_date: string;
  planName: string;
  /** Which group this reservation will belong to once materialised — see
   * payments.renewal_group_id (migration 0067). Used to filter reservations
   * to the same group as the placement being resolved, exactly like a real
   * term's own group_id. */
  group_id: string | null;
  /** The pending payment holding this reservation. */
  paymentId: string;
};

/**
 * The end date of the live term a new one starting on `startDate` directly
 * follows (its end_date is the day before), or null when it follows nothing.
 * Month-shaped plans chain off this so renewals don't drift a day per month —
 * see `termEndDate`. Scoped to the member's group, like every overlap rule.
 */
export async function findFollowedTermEnd(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
  groupId: string | null,
  startDate: string,
): Promise<string | null> {
  const dayBefore = addDaysToIsoDate(startDate, -1);
  let query = supabase
    .from("member_subscriptions")
    .select("end_date")
    .eq("organization_id", organizationId)
    .eq("member_id", memberId)
    .in("status", ["active", "frozen"])
    .is("deleted_at", null)
    .eq("end_date", dayBefore)
    .limit(1);
  if (groupId) query = query.eq("group_id", groupId);
  const { data } = await query;
  return data?.[0]?.end_date ?? null;
}

export async function listPendingRenewalReservations(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<ReservedTerm[]> {
  const [{ data }, { data: terms }] = await Promise.all([
    supabase
      .from("payments")
      .select("id, renewal_plan_name, renewal_duration_days, renewal_start_date, renewal_group_id")
      .eq("organization_id", organizationId)
      .eq("member_id", memberId)
      .eq("status", "pending_confirmation")
      .not("renewal_start_date", "is", null),
    supabase
      .from("member_subscriptions")
      .select("end_date")
      .eq("organization_id", organizationId)
      .eq("member_id", memberId)
      .in("status", ["active", "frozen"])
      .is("deleted_at", null),
  ]);

  // Chain each reservation off the end date it follows — a real term, or an
  // earlier reservation — so a parked month plan ends on the same date the
  // materialised term will.
  const knownEnds = new Set((terms ?? []).map((t) => t.end_date));
  const sorted = [...(data ?? [])].sort((a, b) =>
    (a.renewal_start_date as string).localeCompare(b.renewal_start_date as string),
  );
  return sorted.map((p) => {
    const startDate = p.renewal_start_date as string;
    const durationDays = p.renewal_duration_days as number;
    const dayBefore = addDaysToIsoDate(startDate, -1);
    const endDate = termEndDate(startDate, durationDays, knownEnds.has(dayBefore) ? dayBefore : null);
    knownEnds.add(endDate);
    return {
      id: `pending:${p.id}`,
      status: "active" as const,
      start_date: startDate,
      end_date: endDate,
      planName: (p.renewal_plan_name as string) ?? "Membership",
      group_id: p.renewal_group_id,
      paymentId: p.id,
    };
  });
}

/** Said in one place, because two code paths refuse for this reason: the
 * immediate one (renewMembershipCore) and the deferred one (parking a
 * pending payment's intent). */
export const FROZEN_ANCHOR_MESSAGE =
  "This member's membership is frozen. Unfreeze it first — a frozen membership's end date " +
  "moves when it resumes, so a renewal queued behind it wouldn't line up.";

export type MemberRenewalPlacement = {
  placement: RenewalPlacement;
  terms: SubscriptionRow[];
  reservations: ReservedTerm[];
  /** The anchor is frozen, so its end date will move when it is unfrozen —
   * anything chained behind it would silently become wrong. */
  blockedByFrozenTerm: boolean;
};

/**
 * Where this member's next term belongs, counting both real terms and the
 * ones pending payments have already reserved. The single server-side
 * answer — the payment form, the renew action and the pending-payment
 * intent all resolve through here so none of them can disagree.
 *
 * `groupId`, when given, scopes both `terms` and `reservations` to that one
 * group before resolving placement — a member with a live Zumba term must
 * never have a Main Gym renewal silently chained onto Zumba's end date just
 * because it happens to end later. Omitted (the pre-Groups call shape) it
 * falls back to every one of the member's terms/reservations regardless of
 * group, i.e. today's exact behaviour for a gym that never uses Groups
 * (every plan/subscription there shares the one "General" group anyway).
 */
export async function resolveMemberRenewalPlacement(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
  todayIso: string,
  requestedStartIso?: string | null,
  groupId?: string | null,
): Promise<MemberRenewalPlacement> {
  const [allTerms, allReservations] = await Promise.all([
    listSubscriptionsForMember(supabase, organizationId, memberId),
    listPendingRenewalReservations(supabase, organizationId, memberId),
  ]);

  const terms = groupId ? allTerms.filter((t) => t.group_id === groupId) : allTerms;
  const reservations = groupId
    ? allReservations.filter((r) => r.group_id === groupId)
    : allReservations;

  const placement = resolveRenewalPlacement(
    [...terms, ...reservations],
    todayIso,
    requestedStartIso ?? todayIso,
  );

  return {
    placement,
    terms,
    reservations,
    blockedByFrozenTerm: placement.anchor?.frozen ?? false,
  };
}
