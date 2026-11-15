import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type PlanRow = Database["public"]["Tables"]["membership_plans"]["Row"];
export type PlanGroupRow = Database["public"]["Tables"]["plan_groups"]["Row"];
export type PlanGroupAccessWindowRow = Database["public"]["Tables"]["plan_group_access_windows"]["Row"];

/** Every group under this gym, active first then archived, alphabetical
 * within each — the Plans screen's own section order. The always-present
 * "General" default group (auto-created by resolve_plan_group_id, migration
 * 0067) sorts first within its status bucket so ungrouped/legacy plans have
 * a stable, predictable home at the top rather than wherever alphabetical
 * order happens to put "General". */
export async function listPlanGroups(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  gymId: string,
): Promise<PlanGroupRow[]> {
  const { data, error } = await supabase
    .from("plan_groups")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("gym_id", gymId)
    .order("status", { ascending: true })
    .order("is_default", { ascending: false })
    .order("name", { ascending: true });

  if (error) {
    throw new Error(`Failed to load groups: ${error.message}`);
  }

  return data ?? [];
}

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

/** Weekly access windows for every group in this gym. The group query is
 * separate so an owner who never enables scheduled access pays only one
 * small indexed read, while the client can edit every group without another
 * roundtrip. */
export async function listPlanGroupAccessWindows(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  groupIds: string[],
): Promise<PlanGroupAccessWindowRow[]> {
  if (groupIds.length === 0) return [];
  const { data, error } = await supabase
    .from("plan_group_access_windows")
    .select("*")
    .eq("organization_id", organizationId)
    .in("group_id", groupIds)
    .order("weekday", { ascending: true })
    .order("start_time", { ascending: true });

  if (error) throw new Error(`Failed to load access schedules: ${error.message}`);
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
