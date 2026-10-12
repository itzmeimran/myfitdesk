import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { LIVE_TERM_STATUSES } from "@/core/membership/status";

/**
 * What a membership period still has paying for it — the check that decides
 * whether the period can be cancelled without stranding real money.
 *
 * A period with a succeeded payment against it is never cancelled from here:
 * that money has to be voided or refunded first, so revenue and membership
 * can't contradict each other. A period with a payment still awaiting
 * confirmation is refused too, or confirming it later would settle money
 * against a cancelled period.
 */
export type TermFunding = {
  term: {
    id: string;
    memberId: string;
    branchId: string;
    planName: string;
    startDate: string;
    endDate: string;
    status: string;
    agreedPriceMinor: number;
    currency: string;
  };
  /** Succeeded money against this period, from the database aggregate.
   * Null when the aggregate couldn't be read — treated as "not safe". */
  paidMinor: number | null;
  hasPendingPayment: boolean;
};

export async function loadTermFunding(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  subscriptionId: string,
): Promise<TermFunding | null> {
  const { data: term } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, branch_id, plan_name_snapshot, start_date, end_date, status, agreed_price_minor, currency")
    .eq("organization_id", organizationId)
    .eq("id", subscriptionId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!term) return null;

  const [paid, pending] = await Promise.all([
    supabase.rpc("subscription_paid_minor", { p_subscription_id: subscriptionId }),
    supabase
      .from("payments")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("subscription_id", subscriptionId)
      .eq("status", "pending_confirmation")
      .limit(1),
  ]);

  return {
    term: {
      id: term.id,
      memberId: term.member_id,
      branchId: term.branch_id,
      planName: term.plan_name_snapshot,
      startDate: term.start_date,
      endDate: term.end_date,
      status: term.status,
      agreedPriceMinor: term.agreed_price_minor,
      currency: term.currency,
    },
    paidMinor: paid.error || paid.data === null ? null : Number(paid.data),
    hasPendingPayment: (pending.data?.length ?? 0) > 0,
  };
}

export function isOpenTerm(status: string): boolean {
  return (LIVE_TERM_STATUSES as readonly string[]).includes(status);
}

/** Why this period can't be cancelled right now, or null when it can.
 * `ignoreMinor` discounts a payment about to be voided in the same step. */
export function cancelBlocker(funding: TermFunding, ignoreMinor = 0): string | null {
  if (!isOpenTerm(funding.term.status)) return "This membership period is already cancelled or ended.";
  if (funding.hasPendingPayment) {
    return "A payment for this period is still waiting to be confirmed. Confirm or reject it first.";
  }
  if (funding.paidMinor === null) return "Couldn't check the payments on this period. Try again.";
  if (funding.paidMinor - ignoreMinor > 0) {
    return "Money has been paid towards this period. Void or refund those payments first.";
  }
  return null;
}

/** Cancels one open period. The status guard makes a repeat a no-op. */
export async function cancelOpenTerm(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  subscriptionId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("member_subscriptions")
    .update({ status: "cancelled" })
    .eq("organization_id", organizationId)
    .eq("id", subscriptionId)
    .in("status", [...LIVE_TERM_STATUSES])
    .select("id");
  if (error) return error.message;
  if (!data || data.length === 0) return "This membership period couldn't be cancelled. It may already be cancelled.";
  return null;
}
