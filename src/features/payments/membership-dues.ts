import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import {
  buildMembershipDues,
  dueMinorFor,
  type DueCandidate,
  type MembershipDueRow,
} from "./membership-dues-calc";

export type { MembershipDueRow } from "./membership-dues-calc";

/** Candidate memberships read per branch — generous for a gym, and a hard
 * ceiling so one pathological branch can't fan this out without limit. */
const MAX_CANDIDATES = 2000;
/** `in (...)` lists are sent in the URL; ~100 uuids stays well under limits. */
const IN_CHUNK = 100;
/** A staff session can't see colleagues' payments, so anything it can't prove
 * is settled is confirmed through the SECURITY DEFINER aggregate instead —
 * one RPC each, so bounded. */
const MAX_STAFF_CONFIRMATIONS = 150;
const STAFF_CONFIRM_CONCURRENCY = 8;

type MemberEmbed = {
  first_name: string;
  last_name: string | null;
  phone_e164: string | null;
};

/**
 * Members on this branch who still owe money on a membership — the rows the
 * Payments screen shows as "Pending dues".
 *
 * Deliberately not scoped to any date range: a balance doesn't stop being owed
 * because the calendar moved on. And deliberately a *membership* balance, not
 * `payments.status = 'pending_confirmation'`: a membership sold with "Pay
 * later" (or part-paid) has no payment row at all, so a query over payments
 * can never find it — which is exactly how two members owing ₹1,000 each were
 * invisible on this screen.
 *
 * `role` matters for correctness, not just access. RLS lets an owner read
 * every payment but a staff member only the ones they recorded, so for staff a
 * plain sum over visible rows would under-count what's been paid and invent
 * dues for memberships a colleague already collected. Staff therefore only
 * trust a visible sum that already covers the price, and ask
 * `subscription_paid_minor` (the true aggregate) about the rest.
 */
export async function listMembershipDues(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  role: "owner" | "staff",
): Promise<MembershipDueRow[]> {
  const { data, error } = await supabase
    .from("member_subscriptions")
    .select(
      "id, member_id, plan_name_snapshot, start_date, end_date, status, agreed_price_minor, currency, members!inner(first_name, last_name, phone_e164, status, deleted_at)",
    )
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .in("status", ["active", "frozen", "expired"])
    .gt("agreed_price_minor", 0)
    .is("deleted_at", null)
    .eq("members.status", "active")
    .is("members.deleted_at", null)
    .limit(MAX_CANDIDATES);
  if (error) throw new Error(`Failed to load membership dues: ${error.message}`);

  const candidates: DueCandidate[] = (data ?? []).map((row) => {
    const member = (Array.isArray(row.members) ? row.members[0] : row.members) as unknown as MemberEmbed;
    return {
      subscriptionId: row.id,
      memberId: row.member_id,
      memberName: `${member.first_name} ${member.last_name ?? ""}`.trim(),
      memberPhone: member.phone_e164,
      planName: row.plan_name_snapshot,
      startDate: row.start_date,
      endDate: row.end_date,
      status: row.status as DueCandidate["status"],
      agreedPriceMinor: row.agreed_price_minor,
      currency: row.currency,
    };
  });
  if (candidates.length === 0) return [];

  const visiblePaid = await sumSucceededPayments(
    supabase,
    candidates.map((c) => c.subscriptionId),
  );

  if (role === "owner") return buildMembershipDues(candidates, visiblePaid);

  // Staff: a visible sum that already covers the price proves "settled"; a
  // short one proves nothing. Only a figure the aggregate has confirmed is
  // shown — one that couldn't be confirmed (RPC failure, or past the cap) is
  // left out rather than risk telling staff a colleague's collected
  // membership is still owed.
  const uncertain = candidates
    .filter((c) => dueMinorFor(c.agreedPriceMinor, visiblePaid.get(c.subscriptionId) ?? 0) > 0)
    .slice(0, MAX_STAFF_CONFIRMATIONS);
  const confirmed = await confirmWithAggregate(supabase, uncertain);
  return buildMembershipDues(
    uncertain.filter((c) => confirmed.has(c.subscriptionId)),
    confirmed,
  );
}

async function sumSucceededPayments(
  supabase: SupabaseClient<Database>,
  subscriptionIds: string[],
): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  const chunks: string[][] = [];
  for (let i = 0; i < subscriptionIds.length; i += IN_CHUNK) chunks.push(subscriptionIds.slice(i, i + IN_CHUNK));

  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from("payments")
        .select("subscription_id, amount_minor")
        .in("subscription_id", chunk)
        .eq("status", "succeeded"),
    ),
  );
  for (const result of results) {
    if (result.error) throw new Error(`Failed to load membership dues: ${result.error.message}`);
    for (const p of result.data ?? []) {
      if (!p.subscription_id) continue;
      totals.set(p.subscription_id, (totals.get(p.subscription_id) ?? 0) + p.amount_minor);
    }
  }
  return totals;
}

/** The authoritative paid total per candidate. A subscription whose RPC fails
 * is simply absent from the result. */
async function confirmWithAggregate(
  supabase: SupabaseClient<Database>,
  candidates: DueCandidate[],
): Promise<Map<string, number>> {
  const into = new Map<string, number>();
  let next = 0;
  async function worker() {
    while (next < candidates.length) {
      const c = candidates[next++];
      const { data, error } = await supabase.rpc("subscription_paid_minor", { p_subscription_id: c.subscriptionId });
      if (!error && data !== null) into.set(c.subscriptionId, Number(data));
    }
  }
  await Promise.all(Array.from({ length: Math.min(STAFF_CONFIRM_CONCURRENCY, candidates.length) }, worker));
  return into;
}
