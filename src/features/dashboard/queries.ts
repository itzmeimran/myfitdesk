import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type OverviewStats = {
  activeMembers: number;
  totalMembers: number;
  expiringIn7Days: number;
  expiredCount: number;
};

/**
 * All counts run through the caller's RLS-scoped client — a branch this
 * user can't see contributes nothing, same as any other query in the app.
 */
export async function getOverviewStats(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string | null,
): Promise<OverviewStats> {
  if (!branchId) {
    return { activeMembers: 0, totalMembers: 0, expiringIn7Days: 0, expiredCount: 0 };
  }

  const today = new Date();
  const in7Days = new Date(today);
  in7Days.setDate(in7Days.getDate() + 7);
  const todayStr = today.toISOString().slice(0, 10);
  const in7DaysStr = in7Days.toISOString().slice(0, 10);

  const [totalMembers, activeSubs, expiringSubs, expiredSubs] = await Promise.all([
    supabase
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .is("deleted_at", null),
    supabase
      .from("member_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "active"),
    supabase
      .from("member_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "active")
      .gte("end_date", todayStr)
      .lte("end_date", in7DaysStr),
    supabase
      .from("member_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "expired"),
  ]);

  return {
    totalMembers: totalMembers.count ?? 0,
    activeMembers: activeSubs.count ?? 0,
    expiringIn7Days: expiringSubs.count ?? 0,
    expiredCount: expiredSubs.count ?? 0,
  };
}
