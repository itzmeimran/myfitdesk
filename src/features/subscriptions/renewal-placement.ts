import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import {
  resolveRenewalPlacement,
  termEndDate,
  type RenewalPlacement,
} from "@/core/membership/renewal";
import { listSubscriptionsForMember, type SubscriptionRow } from "@/features/subscriptions/queries";

/**
 * A term a pending payment has already bought but not yet created.
 *
 * A UPI payment lands `pending_confirmation` and its membership is held on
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
  /** The pending payment holding this reservation. */
  paymentId: string;
};

export async function listPendingRenewalReservations(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<ReservedTerm[]> {
  const { data } = await supabase
    .from("payments")
    .select("id, renewal_plan_name, renewal_duration_days, renewal_start_date")
    .eq("organization_id", organizationId)
    .eq("member_id", memberId)
    .eq("status", "pending_confirmation")
    .not("renewal_start_date", "is", null);

  return (data ?? []).map((p) => {
    const startDate = p.renewal_start_date as string;
    const durationDays = p.renewal_duration_days as number;
    return {
      id: `pending:${p.id}`,
      status: "active" as const,
      start_date: startDate,
      end_date: termEndDate(startDate, durationDays),
      planName: (p.renewal_plan_name as string) ?? "Membership",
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
 */
export async function resolveMemberRenewalPlacement(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
  todayIso: string,
  requestedStartIso?: string | null,
): Promise<MemberRenewalPlacement> {
  const [terms, reservations] = await Promise.all([
    listSubscriptionsForMember(supabase, organizationId, memberId),
    listPendingRenewalReservations(supabase, organizationId, memberId),
  ]);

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
