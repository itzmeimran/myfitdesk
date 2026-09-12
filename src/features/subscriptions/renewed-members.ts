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
export type ExpiringTerm = { member_id: string; end_date: string };

export async function findMembersWithLaterTerm(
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

  const { data, error } = await supabase
    .from("member_subscriptions")
    .select("member_id, start_date")
    .eq("organization_id", organizationId)
    .in("member_id", memberIds)
    .in("status", ["active", "frozen"])
    .is("deleted_at", null)
    .gt("start_date", earliestEnd);
  if (error) throw new Error(error.message);

  // Keep the latest expiry per member: a member can appear more than once
  // in `expiring` (two due dates inside the catch-up window), and only a
  // term starting after their *last* expiring one is genuinely a renewal.
  const expiryByMember = new Map<string, string>();
  for (const t of expiring) {
    const current = expiryByMember.get(t.member_id);
    if (!current || t.end_date > current) expiryByMember.set(t.member_id, t.end_date);
  }

  const renewed = new Set<string>();
  for (const row of data ?? []) {
    const expiresOn = expiryByMember.get(row.member_id);
    // Re-check per member — `earliestEnd` is only a batch-wide floor, so a
    // member whose own term ends later needs their own comparison.
    if (expiresOn && row.start_date > expiresOn) renewed.add(row.member_id);
  }
  return renewed;
}
