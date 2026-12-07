import "server-only";
import type { SessionContext } from "@/core/auth/get-session-context";
import { canSeeFinancialReports, canHandlePayments } from "@/core/auth/permissions";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { startOfMonthUtcIso } from "@/core/dates/timezone";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { listMembersDirectoryPage, listMembersWithStatus, countDeletedMembers, type MemberListItem } from "@/features/members/queries";
import { getBranchStats } from "@/features/dashboard/queries";
import { getMemberAvatarUrl } from "@/core/storage/avatar-storage";
import { listMemberIdsWithPendingPayments } from "@/features/payments/queries";
import { resolveMembersPageSize } from "@/features/preferences/member-page-size";

const STATUSES: readonly string[] = ["Active", "Expiring", "Expired", "Frozen"];
const SORT_KEYS = ["newest", "oldest", "name_asc", "name_desc", "expiring_soon", "recently_expired"] as const;
type SortKey = (typeof SORT_KEYS)[number];

/** Compatibility sorting for installations awaiting the directory migration. */
function sortMembers(items: MemberListItem[], sort: SortKey, todayIso: string): MemberListItem[] {
  if (sort === "newest") return items;
  const copy = [...items];
  switch (sort) {
    case "oldest":
      copy.sort((a, b) => a.joinedOn.localeCompare(b.joinedOn) || a.name.localeCompare(b.name));
      break;
    case "name_asc":
      copy.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case "name_desc":
      copy.sort((a, b) => b.name.localeCompare(a.name));
      break;
    case "expiring_soon":
      // Live/upcoming terms ending soonest first, already-expired terms
      // after that (oldest expiry within that group), "No plan" last.
      copy.sort((a, b) => {
        const ra = expiringRank(a, todayIso);
        const rb = expiringRank(b, todayIso);
        return ra !== rb ? ra - rb : (a.endsOn ?? "").localeCompare(b.endsOn ?? "");
      });
      break;
    case "recently_expired":
      // Most recently lapsed first, then live/upcoming terms, "No plan" last.
      copy.sort((a, b) => {
        const ra = recentlyExpiredRank(a, todayIso);
        const rb = recentlyExpiredRank(b, todayIso);
        if (ra !== rb) return ra - rb;
        return ra === 0
          ? (b.endsOn ?? "").localeCompare(a.endsOn ?? "")
          : (a.endsOn ?? "").localeCompare(b.endsOn ?? "");
      });
      break;
  }
  return copy;
}

function expiringRank(m: MemberListItem, todayIso: string): number {
  if (!m.endsOn) return 2;
  return m.endsOn <= todayIso ? 1 : 0;
}

function recentlyExpiredRank(m: MemberListItem, todayIso: string): number {
  if (!m.endsOn) return 2;
  return m.endsOn <= todayIso ? 0 : 1;
}

function dateFilter(raw: string | undefined): string | undefined {
  const iso = raw?.trim();
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso && !iso.startsWith("0000-")
    ? iso
    : undefined;
}

export async function loadDirectory(ctx: SessionContext, sp: Record<string, string | undefined>) {
  const branch = ctx.currentBranch;
  if (!branch) throw new Error("Branch required.");
  const branchId = branch.id;
  const todayIso = todayIsoInTimeZone(branch.timezone);
  const supabase = await createClient();
  const canSeeRevenue = canSeeFinancialReports(ctx.role);
  // Payment status is only a meaningful filter for a role that can actually
  // see payments (P0.2) — a trainer's own read of `payments` is empty by
  // RLS, so offering the filter to them would just be a control that always
  // returns nothing.
  const showPaymentFilter = canHandlePayments(ctx.role);
  const statusFilter = sp.status && STATUSES.includes(sp.status) ? sp.status : undefined;
  const planFilter = sp.plan?.trim() || undefined;
  const expiryFrom = dateFilter(sp.expiryFrom);
  const expiryTo = dateFilter(sp.expiryTo);
  const joinFrom = dateFilter(sp.joinFrom);
  const joinTo = dateFilter(sp.joinTo);
  const payFilter = showPaymentFilter && sp.pay === "due";
  const sortKey: SortKey = (SORT_KEYS as readonly string[]).includes(sp.sort ?? "")
    ? (sp.sort as SortKey)
    : "newest";
  const pageSize = resolveMembersPageSize(sp.pageSize, ctx.preferences.membersPageSize);
  const requestedPage = Math.min(2_147_483_647, Math.max(1, Math.trunc(Number(sp.page) || 1)));
  const organizationId = ctx.organization.id;

  const canManageMembers = ctx.role !== "trainer" && ctx.billing.canWrite;
  const [directory, deletedCount] = await Promise.all([
    withTransientRetry(supabase, async (client) => {
      const page = await listMembersDirectoryPage(client, {
        p_organization_id: organizationId,
        p_branch_id: branchId,
        p_today: todayIso,
        p_search: sp.q,
        p_status: statusFilter,
        p_plan: planFilter,
        p_expiry_from: expiryFrom,
        p_expiry_to: expiryTo,
        p_join_from: joinFrom,
        p_join_to: joinTo,
        p_pending_payment: payFilter,
        p_sort: sortKey,
        p_page_size: pageSize,
        p_page: requestedPage,
        p_month_start: canSeeRevenue ? startOfMonthUtcIso(branch.timezone) : undefined,
      });
      if (page) return { ...page, truncated: false };

      // Compatibility path until the directory migration is installed.
      const [{ items, truncated }, dueIds, [branchStats]] = await Promise.all([
        listMembersWithStatus(client, organizationId, branchId, todayIso, sp.q),
        payFilter ? listMemberIdsWithPendingPayments(client, organizationId, branchId) : [],
        getBranchStats(client, organizationId, [branch], canSeeRevenue),
      ]);
      const dueMembers = new Set(dueIds);
      const filtered = sortMembers(items.filter((m) =>
        (!statusFilter || m.status === statusFilter)
        && (!planFilter || m.planName === planFilter)
        && (!expiryFrom || (m.endsOn !== null && m.endsOn >= expiryFrom))
        && (!expiryTo || (m.endsOn !== null && m.endsOn <= expiryTo))
        && (!joinFrom || m.joinedOn >= joinFrom)
        && (!joinTo || m.joinedOn <= joinTo)
        && (!payFilter || dueMembers.has(m.id)),
      ), sortKey, todayIso);
      const effectivePage = Math.min(requestedPage, Math.max(1, Math.ceil(filtered.length / pageSize)));
      return {
        rows: filtered.slice((effectivePage - 1) * pageSize, effectivePage * pageSize),
        total: filtered.length,
        page: effectivePage,
        truncated,
        branchActive: branchStats?.active ?? items.filter((m) => m.status === "Active").length,
        revenueMinor: branchStats?.revenueMinor ?? null,
        summary: {
          total: items.length,
          expiring: items.filter((m) => m.status === "Expiring").length,
          expired: items.filter((m) => m.status === "Expired").length,
          frozen: items.filter((m) => m.status === "Frozen").length,
          planOptions: [...new Set(items.flatMap((m) => m.planName ? [m.planName] : []))],
        },
      };
    }, "dashboard/members: directory page"),
    canManageMembers ? countDeletedMembers(supabase, organizationId, branchId) : 0,
  ]);

  const { summary, total, page, truncated, branchActive, revenueMinor } = directory;
  const planOptions = [...summary.planOptions].sort((a, b) => a.localeCompare(b));
  const pageItems = await Promise.all(directory.rows.map(async (member) => ({
    id: member.id, name: member.name, memberCode: member.memberCode, phone: member.phone,
    planName: member.planName, status: member.status, startsOn: member.startsOn, endsOn: member.endsOn,
    subscriptionId: member.subscriptionId, subscriptionStatus: member.subscriptionStatus,
    avatarUrl: await getMemberAvatarUrl(supabase, organizationId, member.avatarSource),
  })));
  const hasActiveFilters = Boolean(sp.q || statusFilter || planFilter || expiryFrom || expiryTo || joinFrom || joinTo || payFilter);
  const branchSuffix = `?branch=${branchId}`;
  const { expiring: expiringWithin7, expired: expiredCount, frozen: frozenCount } = summary;
  return { branchId, todayIso, canSeeRevenue, showPaymentFilter, summary, total, page, truncated,
    planOptions, pageItems, hasActiveFilters, branchSuffix, expiringWithin7, expiredCount, frozenCount,
    canManageMembers, deletedCount, branchActive, revenueMinor, currency: branch.currency, pageSize };
}
