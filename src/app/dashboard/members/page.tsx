import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { canSeeFinancialReports, canHandlePayments } from "@/core/auth/permissions";
import { isExpiringToday, todayIsoInTimeZone } from "@/core/membership/status";
import { startOfMonthUtcIso } from "@/core/dates/timezone";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { listMembersDirectoryPage, listMembersWithStatus, countDeletedMembers, type MemberListItem } from "@/features/members/queries";
import { getBranchStats } from "@/features/dashboard/queries";
import { getMemberAvatarUrl } from "@/core/storage/avatar-storage";
import { listMemberIdsWithPendingPayments } from "@/features/payments/queries";
import { ImportMembersSheet } from "@/features/members/components/ImportMembersSheet";
import { MembersFilterBar } from "@/features/members/components/MembersFilterBar";
import { MembersPager } from "@/features/members/components/MembersPager";
import { MemberRowMenu } from "@/features/members/components/MemberRowMenu";
import { PageHeader } from "@/components/PageHeader";
import { KpiBand } from "@/components/KpiBand";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { statusPillClass } from "@/core/ui/status-style";
import { formatMinor } from "@/core/money/format";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";
import { Highlight } from "@/components/Highlight";
import { Avatar } from "@/components/Avatar";
import { AddMemberIcon, ArchiveIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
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

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{
    branch?: string;
    q?: string;
    status?: string;
    plan?: string;
    expiryFrom?: string;
    expiryTo?: string;
    joinFrom?: string;
    joinTo?: string;
    pay?: string;
    sort?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const sp = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(sp));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to list members for yet.
      </div>
    );
  }

  const branchId = ctx.currentBranch.id;
  const todayIso = todayIsoInTimeZone(ctx.currentBranch.timezone);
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

  const branch = ctx.currentBranch;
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
    countDeletedMembers(supabase, organizationId, branchId),
  ]);

  const { summary, total, page, truncated } = directory;
  const planOptions = [...summary.planOptions].sort((a, b) => a.localeCompare(b));
  const pageItems = await Promise.all(directory.rows.map(async (member) => ({
    ...member,
    avatarUrl: await getMemberAvatarUrl(supabase, organizationId, member.avatarSource),
  })));
  const hasActiveFilters = Boolean(sp.q || statusFilter || planFilter || expiryFrom || expiryTo || joinFrom || joinTo || payFilter);
  const branchSuffix = `?branch=${branchId}`;
  const { expiring: expiringWithin7, expired: expiredCount, frozen: frozenCount } = summary;
  const canManageMembers = ctx.role !== "trainer" && ctx.billing.canWrite;

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8">
      <RealtimeRefresher
        subscriptions={[
          { table: "member_subscriptions", filter: `branch_id=eq.${ctx.currentBranch.id}` },
          { table: "members", filter: `branch_id=eq.${ctx.currentBranch.id}` },
        ]}
      />

      <PageHeader
        eyebrow="People"
        title="Members"
        actions={
          <>
            {/* trainer-roles audit #5: canManageMembers already existed for
                this exact purpose (it already gates Import and the per-row
                controls below) but was never applied to this button — a
                trainer saw a working-looking "Add member" CTA that would
                fail at members_insert RLS the moment it was submitted. */}
            {canManageMembers ? <ImportMembersSheet branchId={ctx.currentBranch.id} /> : null}
            {canManageMembers ? (
              <Button variant="primary" icon={AddMemberIcon} href={`/dashboard/members/new${branchSuffix}`}>
                Add member
              </Button>
            ) : null}
          </>
        }
      />

      <KpiBand
        heroFill="ink"
        hero={{ label: "Total", value: String(summary.total) }}
        items={[
          { label: "Active", value: String(directory.branchActive) },
          {
            label: "Expiring",
            value: String(expiringWithin7),
            note: expiringWithin7 > 0 ? "Within 7 days" : null,
            tone: "accent",
            href: `/dashboard/expiry-watch${branchSuffix}`,
          },
          { label: "Expired", value: String(expiredCount), href: `/dashboard/expiry-watch${branchSuffix}` },
          { label: "Frozen", value: String(frozenCount) },
          ...(canSeeRevenue
            ? [
                {
                  label: "Revenue this month",
                  value: formatMinor(directory.revenueMinor ?? 0, branch.currency),
                  tone: "accent" as const,
                },
              ]
            : []),
        ]}
      />

      <MembersFilterBar planOptions={planOptions} showPaymentFilter={showPaymentFilter} />

      {truncated ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[11.5px] font-medium text-accent">
          This branch has more members than can be shown at once — use search to narrow the list.
        </p>
      ) : null}

      {summary.total === 0 && !hasActiveFilters ? (
        <EmptyState title="No members yet" body="Add the first member above." />
      ) : total === 0 ? (
        <EmptyState
          title="No members match"
          body="No members match these filters."
          action={
            hasActiveFilters ? (
              <Link
                href={`/dashboard/members${branchSuffix}`}
                className="text-[11.5px] font-bold text-accent transition-colors hover:text-ink"
              >
                Clear filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="flex flex-col">
            {pageItems.map((m) => (
              <div
                key={m.id}
                className="group flex items-center gap-1 border-b border-line transition-colors hover:bg-sand/40"
              >
                <Link
                  href={`/dashboard/members/${m.id}${branchSuffix}`}
                  prefetch={false}
                  className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-3 sm:flex"
                >
                  <Avatar url={m.avatarUrl} name={m.name} size={44} />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-bold">
                      <Highlight text={m.name} query={sp.q ?? ""} />
                    </span>
                    <span className="truncate text-[10.5px] text-mute">
                      <Highlight text={m.memberCode} query={sp.q ?? ""} /> · {m.planName ?? "No plan"} ·{" "}
                      {m.phone ? <Highlight text={m.phone} query={sp.q ?? ""} /> : "no phone"}
                    </span>
                  </div>
                  <div className="col-start-2 flex min-w-0 items-center gap-1.5 sm:ml-auto sm:flex-shrink-0 sm:flex-col sm:items-end sm:gap-1">
                    <span
                      className={`px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(isExpiringToday(m.status, m.endsOn, todayIso) ? "Expiring" : m.status)}`}
                    >
                      {m.startsOn
                        ? `Starts ${new Date(m.startsOn).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })}`
                        : isExpiringToday(m.status, m.endsOn, todayIso)
                          ? "Expiring today"
                          : m.status}
                    </span>
                    {m.startsOn ? null : m.endsOn ? (
                      <span className="whitespace-nowrap text-[10px] text-mute">
                        {m.status === "Expired" && !isExpiringToday(m.status, m.endsOn, todayIso) ? "ended" : "ends"}{" "}
                        {new Date(m.endsOn).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })}
                      </span>
                    ) : null}
                  </div>
                </Link>
                <MemberRowMenu
                  memberId={m.id}
                  name={m.name}
                  phone={m.phone}
                  branchSuffix={branchSuffix}
                  canManage={canManageMembers}
                  subscriptionId={m.subscriptionId}
                  subscriptionStatus={m.subscriptionStatus}
                  endsOn={m.endsOn}
                />
              </div>
            ))}
          </div>
          <MembersPager total={total} page={page} pageSize={pageSize} unit="members" />
        </>
      )}

      {/* The archive is owner/staff only (members/deleted gates a trainer
          out), so the link is hidden rather than leading to a dead end. */}
      {canManageMembers ? (
        <Button
          variant="secondary"
          size="sm"
          icon={ArchiveIcon}
          href={`/dashboard/members/deleted${branchSuffix}`}
          className="self-start"
        >
          Archived members ({deletedCount})
        </Button>
      ) : null}
    </div>
  );
}
