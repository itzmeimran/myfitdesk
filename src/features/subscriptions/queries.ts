import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { listPlanGroups } from "@/features/plans/queries";

export type PlanRow = Database["public"]["Tables"]["membership_plans"]["Row"] & {
  group_name?: string | null;
};
export type SubscriptionRow = Database["public"]["Tables"]["member_subscriptions"]["Row"];

/** Count sold terms, including renewals and memberships that have ended.
 * Page through history so the Data API's row limit cannot skew popularity. */
async function countPlanSales(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  planIds: string[],
): Promise<Map<string, number>> {
  const sales = new Map<string, number>();
  if (planIds.length === 0) return sales;

  const pageSize = 1000;
  let offset = 0;
  while (true) {
    const { data, error, count } = await supabase
      .from("member_subscriptions")
      .select("plan_id", { count: "exact" })
      .eq("organization_id", organizationId)
      .in("plan_id", planIds)
      .is("deleted_at", null)
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) throw new Error(`Failed to load plan sales: ${error.message}`);
    const rows = data ?? [];
    for (const row of rows) {
      if (row.plan_id) sales.set(row.plan_id, (sales.get(row.plan_id) ?? 0) + 1);
    }
    offset += rows.length;
    if (rows.length === 0 || (count !== null ? offset >= count : rows.length < pageSize)) break;
  }
  return sales;
}

export async function listActivePlans(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  gymId: string,
): Promise<PlanRow[]> {
  const [{ data, error }, groups] = await Promise.all([
    supabase
      .from("membership_plans")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("gym_id", gymId)
      .eq("status", "active")
      .order("name", { ascending: true }),
    listPlanGroups(supabase, organizationId, gymId),
  ]);

  if (error) {
    throw new Error(`Failed to load plans: ${error.message}`);
  }

  const sales = await countPlanSales(supabase, organizationId, (data ?? []).map((plan) => plan.id));
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));
  return (data ?? [])
    .map((plan) => ({
      ...plan,
      group_name: groupNames.get(plan.group_id) ?? null,
    }))
    .sort((a, b) =>
      (sales.get(b.id) ?? 0) - (sales.get(a.id) ?? 0) ||
      a.name.localeCompare(b.name) ||
      (a.group_name ?? "").localeCompare(b.group_name ?? "") ||
      a.id.localeCompare(b.id),
    );
}

export async function listSubscriptionsForMember(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<SubscriptionRow[]> {
  const { data, error } = await supabase
    .from("member_subscriptions")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("member_id", memberId)
    .is("deleted_at", null)
    .order("start_date", { ascending: false });

  if (error) {
    throw new Error(`Failed to load memberships: ${error.message}`);
  }

  return data ?? [];
}
