import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { SessionContext } from "@/core/auth/get-session-context";
import { listSubscriptionsForMember, listActivePlans } from "@/features/subscriptions/queries";
import {
  pickCurrentTerm,
  todayIsoInTimeZone,
} from "@/core/membership/status";
import { resolveRenewalPlacement, termEndDate, type RenewalBasis } from "@/core/membership/renewal";
import { listPendingRenewalReservations } from "@/features/subscriptions/renewal-placement";

export type PaymentPlanOption = {
  id: string;
  name: string;
  groupName?: string | null;
  /** The plan group a term of this plan lands in — what scopes "Switch
   * immediately" (a Zumba term is never ended by a Main Gym switch). */
  groupId?: string | null;
  durationDays: number;
  listPriceMinor: number;
  currency: string;
  /** Null means "no GST on this plan" — never present a rate the plan
   * didn't actually ask for. When the plan has gst_enabled but no percent
   * of its own, this already falls back to the org's gst_default_percent
   * (Phase 4's own rule), so nothing downstream has to know about that
   * fallback a second time. */
  effectiveGstPercent: number | null;
};

export type PaymentTermOption = {
  id: string;
  planId: string | null;
  planName: string;
  groupId?: string | null;
  startDate: string;
  endDate: string;
  status: string;
  agreedPriceMinor: number;
  currency: string;
  /** Successful money attached to this subscription by the authoritative
   * database aggregate. Null means the aggregate was unavailable; callers
   * must not reconstruct it from a possibly incomplete receipt list. */
  paidMinor: number | null;
  /** Null when the caller isn't allowed to be told (see `subscription_paid_minor`
   * — the aggregate is org-scoped, but a failure degrades to "unknown"
   * rather than to a wrong number). */
  outstandingMinor: number | null;
};

/**
 * Everything the payment form needs to decide, for one member, what a
 * payment is actually *for* — which is the question the old form never
 * asked. It defaulted to "Not tied to a specific membership" even for a
 * member sitting on a live plan, so a renewal recorded through it produced
 * an orphan payment and no membership change whatsoever.
 */
export type MemberPaymentContext = {
  memberId: string;
  memberName: string;
  phone: string | null;
  branchName: string | null;
  currency: string;
  todayIso: string;
  /** The term the member holds today (or the nearest one either side) — the
   * same resolver the member page and the members list use, so all three
   * agree about which plan is "current". */
  currentTerm: PaymentTermOption | null;
  /** Every non-deleted term, newest first — the explicit "pay towards a
   * specific membership" picker. */
  terms: PaymentTermOption[];
  plans: PaymentPlanOption[];
  renewal: {
    basis: RenewalBasis;
    startDate: string;
    endDateForCurrentPlan: string | null;
    anchorEndDate: string | null;
    /** A frozen term's end date moves when it is unfrozen, so anything
     * chained onto it would be wrong the moment that happens. */
    blockedByFrozenTerm: boolean;
  };
  /** A pending payment already waiting to buy a term for this member.
   * Renewing again before it resolves would double-book the same days. */
  pendingRenewal: { paymentId: string; planName: string; startDate: string; endDate: string } | null;
};

export async function getMemberPaymentContext(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
  memberId: string,
): Promise<MemberPaymentContext | null> {
  const { data: member } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, branch_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", memberId)
    .is("deleted_at", null)
    .eq("status", "active")
    .maybeSingle();

  if (!member) return null;

  const { data: branch } = await supabase
    .from("branches")
    .select("id, name, currency, timezone, gym_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", member.branch_id)
    .maybeSingle();

  const currency = branch?.currency ?? ctx.organization.default_currency;
  const timeZone = branch?.timezone ?? ctx.organization.default_timezone;
  const todayIso = todayIsoInTimeZone(timeZone);

  const [subscriptions, plans] = await Promise.all([
    listSubscriptionsForMember(supabase, ctx.organization.id, memberId),
    branch ? listActivePlans(supabase, ctx.organization.id, branch.gym_id) : Promise.resolve([]),
  ]);

  // Pending payments that have not yet bought their term. These reserve the
  // days they are for: without counting them, two UPI renewals taken minutes
  // apart would both chain from the same end date and the second would be
  // rejected by no_overlapping_terms at confirmation time — after the money
  // had been taken. Loaded through the same helper the write paths use, so
  // what this screen shows and what the server then does cannot disagree.
  const reserved = await listPendingRenewalReservations(supabase, ctx.organization.id, memberId);

  const currentSub = pickCurrentTerm(subscriptions, todayIso);

  // One authoritative aggregate per term. The payment form only offers live
  // terms, but the member page also uses this context for historical receipt
  // balances. Loading every term here keeps both current and historical
  // accounting independent of whichever payment rows happen to be visible.
  const paidByTerm = new Map<string, number | null>();
  await Promise.all(
    subscriptions.map(async (s) => {
      const { data, error } = await supabase.rpc("subscription_paid_minor", {
        p_subscription_id: s.id,
      });
      paidByTerm.set(s.id, error ? null : Number(data ?? 0));
    }),
  );

  const toOption = (s: (typeof subscriptions)[number]): PaymentTermOption => {
    const paid = paidByTerm.has(s.id) ? paidByTerm.get(s.id)! : null;
    return {
      id: s.id,
      planId: s.plan_id,
      planName: s.plan_name_snapshot,
      groupId: s.group_id,
      startDate: s.start_date,
      endDate: s.end_date,
      status: s.status,
      agreedPriceMinor: s.agreed_price_minor,
      currency: s.currency,
      paidMinor: paid,
      outstandingMinor: paid === null ? null : Math.max(0, s.agreed_price_minor - paid),
    };
  };

  const placement = resolveRenewalPlacement(
    [...subscriptions, ...reserved],
    todayIso,
    todayIso,
  );

  const currentPlan = currentSub?.plan_id ? plans.find((p) => p.id === currentSub.plan_id) : null;
  const pending =
    reserved.length > 0 ? reserved.reduce((best, r) => (r.end_date > best.end_date ? r : best)) : null;

  return {
    memberId: member.id,
    memberName: `${member.first_name} ${member.last_name ?? ""}`.trim(),
    phone: member.phone_e164,
    branchName: branch?.name ?? null,
    currency,
    todayIso,
    currentTerm: currentSub ? toOption(currentSub) : null,
    terms: subscriptions.map(toOption),
    plans: plans.map((p) => ({
      id: p.id,
      name: p.name,
      groupName: p.group_name,
      groupId: p.group_id,
      durationDays: p.duration_days,
      listPriceMinor: p.list_price_minor,
      currency: p.currency,
      effectiveGstPercent: p.gst_enabled ? (p.gst_percent ?? ctx.organization.gst_default_percent) : null,
    })),
    renewal: {
      basis: placement.basis,
      startDate: placement.startDate,
      endDateForCurrentPlan: currentPlan
        ? termEndDate(placement.startDate, currentPlan.duration_days, placement.anchor?.endDate)
        : null,
      anchorEndDate: placement.anchor?.endDate ?? null,
      blockedByFrozenTerm: placement.anchor?.frozen ?? false,
    },
    pendingRenewal: pending
      ? {
          paymentId: pending.paymentId,
          planName: pending.planName,
          startDate: pending.start_date,
          endDate: pending.end_date,
        }
      : null,
  };
}
