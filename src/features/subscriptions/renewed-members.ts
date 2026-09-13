import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

/**
 * "Which of these members have already renewed?" — the single answer used
 * by every reminder path, so the WhatsApp cron and the email cron cannot
 * disagree about who still needs chasing.
 *
 * Why this is needed at all: both crons find expiring members by matching
 * `end_date` against a set of due dates. Terms in this schema **chain**
 * rather than overlap (see resolveRenewalPlacement in
 * src/core/membership/renewal.ts) — a renewal is a separate row starting
 * the day after the current one ends, and `no_overlapping_terms` guarantees
 * it cannot be anything else. So a member who renewed a week ago still has
 * the original, still-expiring term sitting in that result set, and without
 * this filter gets chased to renew something they have already paid for.
 *
 * `frozen` counts alongside `active`: a frozen term has been paid for, and
 * a member who is mid-freeze has not lapsed.
 *
 * Takes an explicit client for the same reason the queue module does — the
 * callers are cron routes holding a service-role client, and this file
 * lives in features/** where importing that client is blocked.
 */
/**
 * `group_id` is what makes this correct since migration 0067. A member can
 * now hold concurrent terms in different plan groups (Main Gym + Zumba), so
 * "this member has a term starting later" is no longer evidence that the
 * expiring term was renewed — a Zumba term booked to start next month would
 * silently suppress the Main Gym expiry reminder. A renewal is a later term
 * **in the same group**. Optional so a caller that genuinely has no group
 * context keeps the old member-wide behaviour rather than failing to compile.
 */
export type ExpiringTerm = { member_id: string; end_date: string; group_id?: string | null };

/** The renewal identity a term is matched on: the member, and — when the
 * caller knows it — the plan group the term belongs to. */
function renewalKey(memberId: string, groupId: string | null | undefined): string {
  return groupId ? `${memberId}:${groupId}` : memberId;
}

export async function findMembersWithLaterTerm(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  expiring: ExpiringTerm[],
): Promise<Set<string>> {
  const renewedKeys = await findRenewedTermKeys(supabase, organizationId, expiring);
  // Back-compatible return: callers that pass no group_id get member ids, so
  // `renewed.has(member_id)` keeps working unchanged.
  return renewedKeys;
}

/**
 * The group-aware form: returns the set of `renewalKey(...)` values that have
 * been renewed. A caller that passes `group_id` must look terms up with the
 * same key, not with a bare member id.
 */
export async function findRenewedTermKeys(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  expiring: ExpiringTerm[],
): Promise<Set<string>> {
  if (expiring.length === 0) return new Set();

  const memberIds = [...new Set(expiring.map((t) => t.member_id))];
  // A batch-wide floor, so this is one query rather than one per member.
  // Anything starting on or before the earliest expiry in the batch cannot
  // be a renewal for anyone in it.
  const earliestEnd = expiring.reduce((min, t) => (t.end_date < min ? t.end_date : min), expiring[0].end_date);

  const groupAware = expiring.some((t) => t.group_id);

  const { data, error } = await supabase
    .from("member_subscriptions")
    .select("member_id, start_date, group_id")
    .eq("organization_id", organizationId)
    .in("member_id", memberIds)
    .in("status", ["active", "frozen"])
    .is("deleted_at", null)
    .gt("start_date", earliestEnd);
  if (error) throw new Error(error.message);

  // Keep the latest expiry per key: a member can appear more than once in
  // `expiring` (several rungs of the reminder ladder, or terms in two plan
  // groups), and only a term starting after their *last* expiring one in
  // that group is genuinely a renewal.
  const expiryByKey = new Map<string, string>();
  for (const t of expiring) {
    const key = renewalKey(t.member_id, groupAware ? t.group_id : null);
    const current = expiryByKey.get(key);
    if (!current || t.end_date > current) expiryByKey.set(key, t.end_date);
  }

  const renewed = new Set<string>();
  for (const row of data ?? []) {
    const key = renewalKey(row.member_id, groupAware ? row.group_id : null);
    const expiresOn = expiryByKey.get(key);
    // Re-check per key — `earliestEnd` is only a batch-wide floor, so a
    // member whose own term ends later needs their own comparison.
    if (expiresOn && row.start_date > expiresOn) renewed.add(key);
  }
  return renewed;
}
