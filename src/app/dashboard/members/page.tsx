import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { canSeeFinancialReports, canHandlePayments } from "@/core/auth/permissions";
import { isExpiringToday, todayIsoInTimeZone } from "@/core/membership/status";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { listMembersWithStatus, countDeletedMembers, type MemberListItem } from "@/features/members/queries";
import { getBranchStats } from "@/features/dashboard/queries";
import { listOutstandingDues } from "@/features/payments/queries";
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

/** Every sort option re-orders the members already fetched for this branch
 * (in this Server Component, not in the browser) — status/plan/expiry are
 * derived at read time rather than stored columns, so there's no database
 * `order by` to defer to here the way search already does. "Newest added"
 * (the default) costs nothing extra: `listMembersWithStatus` already fetches
 * in `created_at desc` order and filtering never disturbs relative order. */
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
  // Plans and trainers used to be loaded here purely to feed the Add-member
  // wizard's props. That form now lives on its own route
  // (/dashboard/members/new) and loads them itself, so listing members costs
  // two fewer round trips than it did.
  const [{ items: allMembers, truncated }, [branchStats], duesResult, deletedCount] = await Promise.all([
    withTransientRetry(
      supabase,
      (client) =>
        listMembersWithStatus(client, ctx.organization.id, branchId, todayIso, sp.q),
      "dashboard/members: listMembersWithStatus",
    ),
    getBranchStats(supabase, ctx.organization.id, [ctx.currentBranch], canSeeRevenue),
    // Only the "Payment due" filter reads these, and it is three queries
    // (one an `in(...)` over every active member), so skip it on every
    // other render of this page: search, sort, paging, realtime refresh.
    showPaymentFilter && sp.pay === "due"
      ? listOutstandingDues(supabase, ctx.organization.id, branchId, ctx.currentBranch.timezone, todayIso, 1, 2000)
      : Promise.resolve({ rows: [], total: 0, totalAmountMinor: 0 }),
    countDeletedMembers(supabase, ctx.organization.id, branchId),
  ]);
  const dueMemberIds = new Set(duesResult.rows.map((r) => r.memberId));

  // Every plan currently held by a member on this branch — cheap to derive
  // from what's already fetched, and only ever offers an option that would
  // actually narrow the list to something.
  const planOptions = [...new Set(allMembers.map((m) => m.planName).filter((p): p is string => Boolean(p)))].sort(
    (a, b) => a.localeCompare(b),
  );

  // The Status dropdown defaults to "All members" — no `?status=` in the URL
  // means no status filter. Picking a status writes it explicitly.
  const statusFilter = sp.status && STATUSES.includes(sp.status) ? sp.status : null;
  const planFilter = sp.plan?.trim() || null;
  const expiryFrom = sp.expiryFrom?.trim() || null;
  const expiryTo = sp.expiryTo?.trim() || null;
  const joinFrom = sp.joinFrom?.trim() || null;
  const joinTo = sp.joinTo?.trim() || null;
  const payFilter = sp.pay === "due";
  const sortKey: SortKey = (SORT_KEYS as readonly string[]).includes(sp.sort ?? "")
    ? (sp.sort as SortKey)
    : "newest";

  let filtered = allMembers;
  if (statusFilter) filtered = filtered.filter((m) => m.status === statusFilter);
  if (planFilter) filtered = filtered.filter((m) => m.planName === planFilter);
  if (expiryFrom) filtered = filtered.filter((m) => m.endsOn !== null && m.endsOn >= expiryFrom);
  if (expiryTo) filtered = filtered.filter((m) => m.endsOn !== null && m.endsOn <= expiryTo);
  if (joinFrom) filtered = filtered.filter((m) => m.joinedOn >= joinFrom);
  if (joinTo) filtered = filtered.filter((m) => m.joinedOn <= joinTo);
  if (payFilter) filtered = filtered.filter((m) => dueMemberIds.has(m.id));
  filtered = sortMembers(filtered, sortKey, todayIso);

  // "All" is the default status, not a choice the user made — only an
  // explicit status counts toward "there's something to clear".
  const hasActiveFilters = Boolean(
    sp.q ||
      (sp.status && sp.status !== "All") ||
      planFilter ||
      expiryFrom ||
      expiryTo ||
      joinFrom ||
      joinTo ||
      payFilter,
  );

  const pageSize = resolveMembersPageSize(sp.pageSize, ctx.preferences.membersPageSize);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(1, Number(sp.page) || 1), totalPages);
  const pageItems = filtered.slice((page - 1) * pageSize, page * pageSize);

  const branchSuffix = `?branch=${ctx.currentBranch.id}`;
  const expiringWithin7 = allMembers.filter((m) => m.status === "Expiring").length;
  const expiredCount = allMembers.filter((m) => m.status === "Expired").length;
  const frozenCount = allMembers.filter((m) => m.status === "Frozen").length;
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
        hero={{ label: "Total", value: String(allMembers.length) }}
        items={[
          { label: "Active", value: String(branchStats?.active ?? allMembers.filter((m) => m.status === "Active").length) },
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
                  value: formatMinor(branchStats?.revenueMinor ?? 0, branchStats?.currency ?? "INR"),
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

      {allMembers.length === 0 ? (
        <EmptyState title="No members yet" body="Add the first member above." />
      ) : filtered.length === 0 ? (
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
                  <Avatar url={m.avatarUrl} name={m.name} size={36} />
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
                />
              </div>
            ))}
          </div>
          <MembersPager total={filtered.length} page={page} pageSize={pageSize} unit="members" />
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
