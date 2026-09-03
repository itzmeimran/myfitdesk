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

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export type RevenueSummary = {
  collectedMinor: number;
  pendingMinor: number;
  pendingCount: number;
  currency: string;
};

/** Sums this calendar month's succeeded payments plus everything still
 * pending confirmation, for the Overview/Payments "Collected" cards. */
export async function getRevenueSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string | null,
): Promise<RevenueSummary> {
  if (!branchId) {
    return { collectedMinor: 0, pendingMinor: 0, pendingCount: 0, currency: "INR" };
  }

  const now = new Date();
  const monthStart = isoDate(new Date(now.getFullYear(), now.getMonth(), 1));

  const [succeeded, pending] = await Promise.all([
    supabase
      .from("payments")
      .select("amount_minor, currency")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "succeeded")
      .gte("paid_at", monthStart),
    supabase
      .from("payments")
      .select("amount_minor, currency")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "pending_confirmation"),
  ]);

  if (succeeded.error) throw new Error(`Failed to load revenue: ${succeeded.error.message}`);
  if (pending.error) throw new Error(`Failed to load revenue: ${pending.error.message}`);

  const collectedMinor = (succeeded.data ?? []).reduce((sum, p) => sum + p.amount_minor, 0);
  const pendingRows = pending.data ?? [];
  const pendingMinor = pendingRows.reduce((sum, p) => sum + p.amount_minor, 0);
  const currency = succeeded.data?.[0]?.currency ?? pendingRows[0]?.currency ?? "INR";

  return { collectedMinor, pendingMinor, pendingCount: pendingRows.length, currency };
}

export type BranchStripItem = { id: string; name: string; active: number; expiring: number };

/** Active + expiring-in-7-days counts for every branch in the org, for the
 * Overview "Across branches" strip. */
export async function getBranchStrip(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branches: { id: string; name: string }[],
): Promise<BranchStripItem[]> {
  if (branches.length === 0) return [];

  const branchIds = branches.map((b) => b.id);
  const today = new Date();
  const in7Days = new Date(today);
  in7Days.setDate(in7Days.getDate() + 7);
  const todayStr = isoDate(today);
  const in7DaysStr = isoDate(in7Days);

  const [activeRes, expiringRes] = await Promise.all([
    supabase
      .from("member_subscriptions")
      .select("branch_id")
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .in("branch_id", branchIds),
    supabase
      .from("member_subscriptions")
      .select("branch_id")
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .gte("end_date", todayStr)
      .lte("end_date", in7DaysStr)
      .in("branch_id", branchIds),
  ]);

  if (activeRes.error) throw new Error(`Failed to load branch stats: ${activeRes.error.message}`);
  if (expiringRes.error) throw new Error(`Failed to load branch stats: ${expiringRes.error.message}`);

  const countBy = (rows: { branch_id: string }[]) => {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.branch_id, (counts.get(row.branch_id) ?? 0) + 1);
    return counts;
  };
  const activeCounts = countBy(activeRes.data ?? []);
  const expiringCounts = countBy(expiringRes.data ?? []);

  return branches.map((b) => ({
    id: b.id,
    name: b.name,
    active: activeCounts.get(b.id) ?? 0,
    expiring: expiringCounts.get(b.id) ?? 0,
  }));
}

export type BranchStatsItem = {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  active: number;
  expiring: number;
  revenueMinor: number;
};

/** Active/expiring-in-7-days counts plus this month's collected revenue for
 * every branch in the org, for the Branches screen's stat cards. Like
 * `getBranchStrip`, but adds revenue — kept separate rather than folding
 * revenue into `getBranchStrip` itself, since the Overview strip and the
 * branch-switch sheet that also call it don't need the extra query. */
export async function getBranchStats(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branches: { id: string; name: string; timezone: string; currency: string }[],
): Promise<BranchStatsItem[]> {
  if (branches.length === 0) return [];

  const branchIds = branches.map((b) => b.id);
  const today = new Date();
  const in7Days = new Date(today);
  in7Days.setDate(in7Days.getDate() + 7);
  const todayStr = isoDate(today);
  const in7DaysStr = isoDate(in7Days);
  const monthStart = isoDate(new Date(today.getFullYear(), today.getMonth(), 1));

  const [activeRes, expiringRes, revenueRes] = await Promise.all([
    supabase
      .from("member_subscriptions")
      .select("branch_id")
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .in("branch_id", branchIds),
    supabase
      .from("member_subscriptions")
      .select("branch_id")
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .gte("end_date", todayStr)
      .lte("end_date", in7DaysStr)
      .in("branch_id", branchIds),
    supabase
      .from("payments")
      .select("branch_id, amount_minor")
      .eq("organization_id", organizationId)
      .eq("status", "succeeded")
      .gte("paid_at", monthStart)
      .in("branch_id", branchIds),
  ]);

  if (activeRes.error) throw new Error(`Failed to load branch stats: ${activeRes.error.message}`);
  if (expiringRes.error) throw new Error(`Failed to load branch stats: ${expiringRes.error.message}`);
  if (revenueRes.error) throw new Error(`Failed to load branch stats: ${revenueRes.error.message}`);

  const countBy = (rows: { branch_id: string }[]) => {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.branch_id, (counts.get(row.branch_id) ?? 0) + 1);
    return counts;
  };
  const activeCounts = countBy(activeRes.data ?? []);
  const expiringCounts = countBy(expiringRes.data ?? []);

  const revenueByBranch = new Map<string, number>();
  for (const p of revenueRes.data ?? []) {
    revenueByBranch.set(p.branch_id, (revenueByBranch.get(p.branch_id) ?? 0) + p.amount_minor);
  }

  return branches.map((b) => ({
    id: b.id,
    name: b.name,
    timezone: b.timezone,
    currency: b.currency,
    active: activeCounts.get(b.id) ?? 0,
    expiring: expiringCounts.get(b.id) ?? 0,
    revenueMinor: revenueByBranch.get(b.id) ?? 0,
  }));
}

export type ExpiringSoonItem = {
  subscriptionId: string;
  memberId: string;
  name: string;
  phone: string | null;
  plan: string;
  endsOn: string;
  daysLeft: number;
};

/** The soonest-expiring active subscriptions on this branch, for the
 * Overview "Expiring this week" list. */
export async function getExpiringSoon(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string | null,
  limit = 5,
): Promise<ExpiringSoonItem[]> {
  if (!branchId) return [];

  const today = new Date();
  const in7Days = new Date(today);
  in7Days.setDate(in7Days.getDate() + 7);
  const todayStr = isoDate(today);
  const in7DaysStr = isoDate(in7Days);

  const { data: subs, error } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, end_date, plan_name_snapshot")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "active")
    .gte("end_date", todayStr)
    .lte("end_date", in7DaysStr)
    .order("end_date", { ascending: true })
    .limit(limit);

  if (error) throw new Error(`Failed to load expiring memberships: ${error.message}`);
  if (!subs || subs.length === 0) return [];

  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164")
    .in(
      "id",
      subs.map((s) => s.member_id),
    );

  if (membersError) throw new Error(`Failed to load expiring memberships: ${membersError.message}`);

  const byId = new Map((members ?? []).map((m) => [m.id, m]));

  return subs.map((s) => {
    const m = byId.get(s.member_id);
    const daysLeft = Math.max(
      0,
      Math.round((new Date(s.end_date).getTime() - today.getTime()) / 86_400_000),
    );
    return {
      subscriptionId: s.id,
      memberId: s.member_id,
      name: m ? `${m.first_name} ${m.last_name ?? ""}`.trim() : "Unknown member",
      phone: m?.phone_e164 ?? null,
      plan: s.plan_name_snapshot,
      endsOn: s.end_date,
      daysLeft,
    };
  });
}

export type LapsedSummary = { total: number; last30Days: number };

/** Expired-subscription counts for the Overview "Lapsed memberships" card. */
export async function getLapsedSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string | null,
): Promise<LapsedSummary> {
  if (!branchId) return { total: 0, last30Days: 0 };

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const cutoff = isoDate(thirtyDaysAgo);

  const [totalRes, recentRes] = await Promise.all([
    supabase
      .from("member_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "expired"),
    supabase
      .from("member_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "expired")
      .gte("end_date", cutoff),
  ]);

  if (totalRes.error) throw new Error(`Failed to load lapsed memberships: ${totalRes.error.message}`);
  if (recentRes.error) throw new Error(`Failed to load lapsed memberships: ${recentRes.error.message}`);

  return { total: totalRes.count ?? 0, last30Days: recentRes.count ?? 0 };
}
