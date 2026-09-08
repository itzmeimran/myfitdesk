import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type PlanRow = Database["public"]["Tables"]["membership_plans"]["Row"];

export async function listPlans(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  gymId: string,
): Promise<PlanRow[]> {
  const { data, error } = await supabase
    .from("membership_plans")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("gym_id", gymId)
    .order("status", { ascending: true })
    .order("name", { ascending: true });

  if (error) {
    throw new Error(`Failed to load plans: ${error.message}`);
  }

  return data ?? [];
}

/** Active-subscription count per plan, across every branch in the org — the
 * "N members on this plan" line and share-of-members bar on the Plans screen.
 *
 * Audit M-5: a soft-deleted member's active term survives deletion by design
 * (P0.4 — history is never destroyed), so without the `members!inner` embed
 * this counted a departed member as still "on" whatever plan they were last
 * subscribed to, forever — the same shape of bug P0.1 fixed for the
 * dashboard tiles, not yet applied here since this query wasn't in that
 * pass's scope. */
export async function countActiveSubscriptionsByPlan(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Map<string, number>> {
  const { data, error } = await supabase
    .from("member_subscriptions")
    .select("plan_id, members!inner(deleted_at)")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .is("members.deleted_at", null)
    .not("plan_id", "is", null);

  if (error) {
    throw new Error(`Failed to load plan usage: ${error.message}`);
  }

  const counts = new Map<string, number>();
  for (const row of data ?? []) {
    if (!row.plan_id) continue;
    counts.set(row.plan_id, (counts.get(row.plan_id) ?? 0) + 1);
  }
  return counts;
}
