"use client";

import { useState } from "react";
import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { isExpiringToday } from "@/core/membership/status";
import { ImportMembersSheet } from "@/features/members/components/ImportMembersSheet";
import { MembersFilterBar } from "@/features/members/components/MembersFilterBar";
import { MembersPager } from "@/features/members/components/MembersPager";
import { MemberRowMenu } from "@/features/members/components/MemberRowMenu";
import { PageHeader } from "@/components/PageHeader";
import { KpiBand } from "@/components/KpiBand";
import { statusPillClass } from "@/core/ui/status-style";
import { formatMinor } from "@/core/money/format";
import { Highlight } from "@/components/Highlight";
import { Avatar } from "@/components/Avatar";
import { AddMemberIcon, ArchiveIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { createListPageCache, fetchListPage } from "@/features/dashboard/list-page-cache";
import { useListRevision } from "@/features/dashboard/ListRevision";
import type { loadDirectory } from "../load-directory";

const useDirectory = createListPageCache<Awaited<ReturnType<typeof loadDirectory>>>(async key => {
  const [scope, query] = JSON.parse(key) as [string, string];
  return fetchListPage<Awaited<ReturnType<typeof loadDirectory>>>("/api/members-directory?" + query, scope);
});

export function CachedDirectory({ scope, query, search }: { scope: string; query: string; search: string }) {
  const { data, failed, retry } = useDirectory(JSON.stringify([scope, query]), useListRevision());
  // Keep the toolbar mounted while a new search or filter is loading. Only
  // render rows belonging to the current query.
  const [previous, setPrevious] = useState(data);
  if (data && previous !== data) setPrevious(data);
  const shell = data ?? previous;
  if (!shell && !failed) return <p role="status" className="p-5">Loading members…</p>;
  const warning = failed && <p role="alert" className="p-4">Couldn’t refresh members. <button onClick={retry}>Try again</button></p>;
  if (!shell) return warning;
  const { branchId, todayIso, canSeeRevenue, showPaymentFilter, summary, total, page, truncated,
    planOptions, pageItems, hasActiveFilters, branchSuffix, expiringWithin7, expiredCount, frozenCount,
    canManageMembers, deletedCount, branchActive, revenueMinor, currency, pageSize } = shell;

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8">
      {warning}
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
            {canManageMembers ? <ImportMembersSheet branchId={branchId} /> : null}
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
          { label: "Active", value: String(branchActive) },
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
                  value: formatMinor(revenueMinor ?? 0, currency),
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

      {!data ? (failed ? null : <p role="status" className="p-4">Loading members…</p>) : summary.total === 0 && !hasActiveFilters ? (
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
                  <Avatar url={m.avatarUrl} fallbackUrl={`/api/member-avatar?branch=${branchId}&member=${m.id}`} name={m.name} size={44} />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-bold">
                      <Highlight text={m.name} query={search} />
                    </span>
                    <span className="truncate text-[10.5px] text-mute">
                      <Highlight text={m.memberCode} query={search} /> · {m.planName ?? "No plan"} ·{" "}
                      {m.phone ? <Highlight text={m.phone} query={search} /> : "no phone"}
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
