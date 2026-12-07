import Link from "next/link";
import { KpiBand, type KpiItem } from "@/components/KpiBand";
import { PageHeader } from "@/components/PageHeader";
import { getSessionContext } from "@/core/auth/get-session-context";
import { canHandlePayments, canSeeFinancialReports } from "@/core/auth/permissions";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { RECENTLY_EXPIRED_DISPLAY_DAYS, UPCOMING_EXPIRY_WATCH_DAYS, todayIsoInTimeZone } from "@/core/membership/status";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { loadExpiryBoard } from "@/features/expiry-watch/board";
import { relativeDayLabel } from "@/features/expiry-watch/message";
import { buildMemberFollowUps, type MemberFollowUp, type QueueMoney } from "@/features/follow-up/queue";
import { listDueLeadFollowUps } from "@/features/leads/queries";
import { MembersPager } from "@/features/members/components/MembersPager";
import { listMembershipDues } from "@/features/payments/membership-dues";

const PAGE_SIZES = [10, 25, 50];
const LEAD_PREVIEW_SIZE = 25;
const ACTION = "text-[12px] font-bold text-accent underline-offset-4 hover:underline";
const EVIDENCE_LABELS = {
  failed: "Reminder failed",
  opened: "WhatsApp opened",
  queued: "Reminder queued",
  sent: "Reminder sent",
  delivered: "Reminder delivered",
} as const;

function formatAmounts(amounts: QueueMoney[], fallback: string) {
  return amounts.length ? amounts.map(({ minor, currency }) => formatMinor(minor, currency)).join(" · ") : fallback;
}

export default async function FollowUpPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; page?: string; pageSize?: string }>;
}) {
  const params = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(params));
  const branch = ctx.currentBranch;
  if (!branch || !canHandlePayments(ctx.role)) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        {branch ? "The follow-up queue is available to owners and staff." : "Select a branch to see its follow-ups."}
      </div>
    );
  }

  const showFinancialTotals = canSeeFinancialReports(ctx.role);
  const orgId = ctx.organization.id;
  const today = todayIsoInTimeZone(branch.timezone);
  const supabase = await createClient();
  const [expiry, dues, leads] = await withTransientRetry(
    supabase,
    (client) => Promise.all([
      loadExpiryBoard(client, orgId, branch.id, branch.timezone,
        RECENTLY_EXPIRED_DISPLAY_DAYS, UPCOMING_EXPIRY_WATCH_DAYS,
        { includeAvatars: false, includeRenewalEstimate: showFinancialTotals }),
      listMembershipDues(client, orgId, branch.id, ctx.role === "owner" ? "owner" : "staff"),
      listDueLeadFollowUps(client, orgId, branch.id, today, LEAD_PREVIEW_SIZE),
    ]),
    "dashboard/follow-up",
  );
  const queue = buildMemberFollowUps([...expiry.today, ...expiry.expired, ...expiry.upcoming], dues, today, showFinancialTotals);
  const branchParam = `?branch=${branch.id}`;
  const leadsHref = `/dashboard/leads${branchParam}&status=due_follow_up`;
  const requestedSize = Number(params.pageSize);
  const pageSize = PAGE_SIZES.includes(requestedSize) ? requestedSize : 25;
  const requestedPage = Math.max(1, Math.trunc(Number(params.page) || 1));
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(queue.rows.length / pageSize)));
  const memberRows = queue.rows.slice((page - 1) * pageSize, page * pageSize);
  const summary: KpiItem[] = [
    { label: "Renewal opportunities", value: String(queue.renewalCount), href: `/dashboard/expiry-watch${branchParam}` },
    { label: "Leads due", value: String(leads.total), href: "#lead-follow-ups" },
  ];
  if (showFinancialTotals) {
    summary.push(
      { label: "Membership dues", value: formatAmounts(queue.dueTotals, formatMinor(0, branch.currency)), note: "Started memberships" },
      {
        label: "Estimated renewal value",
        value: formatAmounts(queue.estimateTotals, "—"),
        note: queue.pricedRenewalCount
          ? `Previous agreed prices for ${queue.pricedRenewalCount} of ${queue.renewalCount} opportunities`
          : null,
      },
    );
  }

  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8">
      <PageHeader eyebrow="Operations" title="Follow-up queue" subtitle={`${branch.name} · ${formatIsoDateForDisplay(today)}`} />
      <KpiBand heroFill="ink" hero={{ label: "Members to follow up", value: String(queue.rows.length) }} items={summary} />
      <section aria-labelledby="member-follow-ups" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-[1.5px] border-line pb-2">
          <h2 id="member-follow-ups" className="font-display text-[20px]">Member follow-ups</h2>
          <Link className={ACTION} href={`/dashboard/expiry-watch${branchParam}`}>Expiry Watch</Link>
        </div>
        {memberRows.length ? (
          <>
            <ul className="divide-y-[1.5px] divide-line">
              {memberRows.map((row) => <MemberRow key={row.memberId} row={row} branchParam={branchParam} />)}
            </ul>
            <MembersPager total={queue.rows.length} page={page} pageSize={pageSize} pageSizes={PAGE_SIZES} unit="members" />
          </>
        ) : <p className="text-[13px] text-mute">No renewals or membership dues to follow up.</p>}
      </section>

      <section aria-labelledby="lead-follow-ups" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-[1.5px] border-line pb-2">
          <h2 id="lead-follow-ups" className="scroll-mt-24 font-display text-[20px]">Lead follow-ups</h2>
          <Link className={ACTION} href={leadsHref}>View all due leads</Link>
        </div>
        {leads.rows.length ? (
          <ul className="divide-y-[1.5px] divide-line">
            {leads.rows.map((lead) => (
              <li key={lead.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="break-words text-[13px] font-bold">{lead.name}</span>
                  <span className="text-[11.5px] text-mute">
                    {lead.dueOn === today ? "Due today" : `Overdue since ${formatIsoDateForDisplay(lead.dueOn)}`}
                  </span>
                </div>
                <Link className={ACTION} prefetch={false}
                  href={`${leadsHref}&q=${encodeURIComponent(lead.name)}`} aria-label={`Open lead follow-up for ${lead.name}`}>
                  Open in Leads
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-[13px] text-mute">No lead follow-ups are due.</p>}
        {leads.total > leads.rows.length && (
          <p className="text-[11.5px] text-mute">Showing the {leads.rows.length} oldest of {leads.total} due leads.</p>
        )}
      </section>
    </div>
  );
}

function MemberRow({ row, branchParam }: { row: MemberFollowUp; branchParam: string }) {
  const renewal = row.renewal;
  const todayEvidence = renewal?.todayEvidence;
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2 py-3.5">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Link className="w-fit break-words text-[13px] font-bold hover:underline" prefetch={false}
          href={`/dashboard/members/${row.memberId}${branchParam}`}>
          {row.name.trim() || "Unnamed member"}
        </Link>
        {renewal && (
          <div className="flex flex-wrap gap-x-2 text-[11.5px] text-mute">
            <span>{renewal.planName || "Membership"} {renewal.daysFromToday < 0 ? "expired" : "expires"} {relativeDayLabel(renewal.daysFromToday)}</span>
            {todayEvidence && todayEvidence !== "none" && <span>· {EVIDENCE_LABELS[todayEvidence]} today</span>}
            {renewal.renewalEstimate && (
              <span>· Est. renewal {formatMinor(renewal.renewalEstimate.minor, renewal.renewalEstimate.currency)}</span>
            )}
          </div>
        )}
        {row.dues.length > 0 && (
          <ul className="flex flex-col gap-1 text-[11.5px]">
            {row.dues.map((due) => (
              <li key={due.subscriptionId}><span className="font-bold">{formatMinor(due.dueMinor, due.currency)} due</span>
                <span className="text-mute"> · {due.planName} · Started {formatIsoDateForDisplay(due.startDate)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {renewal && (
        <Link className={ACTION} prefetch={false}
          href={`/dashboard/expiry-watch${branchParam}&focus=${renewal.subscriptionId}#expiry-${renewal.subscriptionId}`}>Review renewal</Link>
      )}
    </li>
  );
}
