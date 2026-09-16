import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { canSeeFinancialReports } from "@/core/auth/permissions";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { listMembersWithStatus } from "@/features/members/queries";
import { getBranchStats } from "@/features/dashboard/queries";
import { ImportMembersSheet } from "@/features/members/components/ImportMembersSheet";
import { MembersFilterBar } from "@/features/members/components/MembersFilterBar";
import { MembersPager } from "@/features/members/components/MembersPager";
import { PageHeader } from "@/components/PageHeader";
import { KpiBand } from "@/components/KpiBand";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { statusPillClass } from "@/core/ui/status-style";
import { formatMinor } from "@/core/money/format";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";
import { Highlight } from "@/components/Highlight";
import { Avatar } from "@/components/Avatar";
import { AddMemberIcon, NextIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BTN_PRIMARY } from "@/core/ui/button-styles";

const STATUSES: readonly string[] = ["Active", "Expiring", "Expired"];
const PAGE_SIZES = [3, 5, 6, 10, 25];

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{
    branch?: string;
    q?: string;
    status?: string;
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
  // Plans and trainers used to be loaded here purely to feed the Add-member
  // wizard's props. That form now lives on its own route
  // (/dashboard/members/new) and loads them itself, so listing members costs
  // two fewer round trips than it did.
  const [{ items: allMembers, truncated }, [branchStats]] = await Promise.all([
    withTransientRetry(
      supabase,
      (client) =>
        listMembersWithStatus(client, ctx.organization.id, branchId, todayIso, sp.q, ctx.organization.grace_period_days),
      "dashboard/members: listMembersWithStatus",
    ),
    getBranchStats(supabase, ctx.organization.id, [ctx.currentBranch], canSeeRevenue),
  ]);

  const statusFilter = sp.status && STATUSES.includes(sp.status) ? sp.status : null;
  const filtered = statusFilter ? allMembers.filter((m) => m.status === statusFilter) : allMembers;

  const pageSize = PAGE_SIZES.includes(Number(sp.pageSize)) ? Number(sp.pageSize) : 6;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(1, Number(sp.page) || 1), totalPages);
  const pageItems = filtered.slice((page - 1) * pageSize, page * pageSize);

  const branchSuffix = `?branch=${ctx.currentBranch.id}`;
  const expiringWithin7 = allMembers.filter((m) => m.status === "Expiring").length;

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
            {ctx.role !== "trainer" ? <ImportMembersSheet branchId={ctx.currentBranch.id} /> : null}
            <Link
              href={`/dashboard/members/new${branchSuffix}`}
              className={BTN_PRIMARY}
            >
              <AddMemberIcon size={ICON_SIZE.button} aria-hidden />
              Add member
            </Link>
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
          },
          ...(canSeeRevenue
            ? [{ label: "Revenue", value: formatMinor(branchStats?.revenueMinor ?? 0, branchStats?.currency ?? "INR"), tone: "accent" as const }]
            : []),
        ]}
      />

      <MembersFilterBar />

      {truncated ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[11.5px] font-medium text-accent">
          This branch has more members than can be shown at once — use search to narrow the list.
        </p>
      ) : null}

      {allMembers.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No members yet</span>
          <p className="text-[12px] text-mute">Add the first member above.</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No members match</span>
          <p className="text-[12px] text-mute">Try another name, number or filter.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-col">
            {pageItems.map((m) => (
              <Link
                key={m.id}
                href={`/dashboard/members/${m.id}${branchSuffix}`}
                className="group flex items-center gap-3 border-b border-line py-3 transition-colors hover:bg-sand/40"
              >
                <Avatar url={m.avatarUrl} name={m.name} size={36} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13px] font-bold">
                    <Highlight text={m.name} query={sp.q ?? ""} />
                  </span>
                  <span className="text-[10.5px] text-mute">
                    <Highlight text={m.memberCode} query={sp.q ?? ""} /> · {m.planName ?? "No plan"} ·{" "}
                    {m.phone ? <Highlight text={m.phone} query={sp.q ?? ""} /> : "no phone"}
                  </span>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-1">
                  <span
                    className={`px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(m.status)}`}
                  >
                    {m.status}
                  </span>
                  {m.endsOn ? (
                    <span className="text-[10px] text-mute">
                      {m.status === "Expired" ? "ended" : "ends"}{" "}
                      {new Date(m.endsOn).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                    </span>
                  ) : null}
                </div>
                <NextIcon
                  size={13}
                  aria-hidden
                  className="hidden flex-shrink-0 text-mute3 transition-transform group-hover:translate-x-0.5 group-hover:text-mute sm:block"
                />
              </Link>
            ))}
          </div>
          <MembersPager total={filtered.length} page={page} pageSize={pageSize} unit="members" />
        </>
      )}

      <Link
        href={`/dashboard/members/deleted${branchSuffix}`}
        className="self-start text-[10.5px] font-bold text-mute transition-colors hover:text-ink"
      >
        Deleted members
      </Link>
    </div>
  );
}
