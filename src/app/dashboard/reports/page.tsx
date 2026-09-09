import { formatMinor } from "@/core/money/format";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { loadFinancialReport, ReportAccessError } from "@/features/reports/service";
import { BreakdownChart, StatusColumns } from "@/features/reports/components/BreakdownChart";
import { DownloadReport } from "@/features/reports/components/DownloadReport";
import { InsightsPanel } from "@/features/reports/components/InsightsPanel";
import { PeriodSelector } from "@/features/reports/components/PeriodSelector";
import { RevenueTrendChart } from "@/features/reports/components/RevenueTrendChart";
import { SummaryCard } from "@/features/reports/components/SummaryCard";
import type { BreakdownSlice } from "@/features/reports/types";

/**
 * Financial Reports — the aggregate view of the money the Payments screen
 * lists one row at a time.
 *
 * Owner-only, and the check lives in `loadFinancialReport` rather than
 * here, so the CSV route enforces exactly the same rule. Hiding the nav
 * item (see nav-items.ts) is presentation; this is the gate.
 *
 * Everything on the page is aggregated on the server for the period in the
 * URL, and every figure comes from a payment somebody actually recorded.
 * Where a metric has no data behind it — no add-ons exist in this schema,
 * no expenses are tracked anywhere — the page says so in words rather than
 * rendering a zero that reads as a real measurement.
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{
    branch?: string | string[];
    period?: string;
    start?: string;
    end?: string;
    scope?: string;
  }>;
}) {
  const sp = await searchParams;
  const branch = Array.isArray(sp.branch) ? sp.branch[0] : sp.branch;

  let loaded;
  try {
    loaded = await loadFinancialReport({
      branch,
      period: sp.period,
      start: sp.start,
      end: sp.end,
      scope: sp.scope,
    });
  } catch (error) {
    if (error instanceof ReportAccessError) {
      return (
        <div className="flex flex-col gap-3 px-4 py-10 text-center md:px-8">
          <h1 className="font-display text-2xl tracking-[-0.025em]">Financial Reports</h1>
          <p className="mx-auto max-w-sm text-[12.5px] leading-relaxed text-mute">{error.message}</p>
        </div>
      );
    }
    throw error;
  }

  const { ctx, report, applied } = loaded;
  const money = (minor: number) => formatMinor(minor, report.currency);
  // Every branch the owner can see, archived included — see the note in
  // service.ts on why a consolidated report must not drop archived branches.
  const visibleBranches = ctx.branches.map((b) => ({ id: b.id, name: b.name }));

  const exportParams = new URLSearchParams();
  if (branch) exportParams.set("branch", branch);
  exportParams.set("period", applied.periodKind);
  if (applied.periodKind === "custom") {
    exportParams.set("start", applied.startDate);
    exportParams.set("end", applied.endDate);
  }
  exportParams.set("scope", applied.scope);

  const membership = report.membership;
  const newVsRenewal: BreakdownSlice[] = membership
    ? [
        {
          key: "new",
          label: "New members",
          amountMinor: membership.newRevenueMinor,
          count: membership.newTransactions,
          share: 0,
        },
        {
          key: "renewal",
          label: "Renewals",
          amountMinor: membership.renewalRevenueMinor,
          count: membership.renewalTransactions,
          share: 0,
        },
      ].map((slice, _index, all) => {
        const total = all.reduce((sum, s) => sum + s.amountMinor, 0);
        return { ...slice, share: total === 0 ? 0 : slice.amountMinor / total };
      })
    : [];

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-2xl tracking-[-0.025em]">Financial Reports</h1>
          <p className="text-[11.5px] text-mute">
            {report.period.label} · {report.scope.label}
          </p>
        </div>
        <DownloadReport
          report={report}
          csvHref={`/dashboard/reports/export?${exportParams.toString()}`}
          logoUrl={ctx.organization.logo_url}
        />
      </div>

      <PeriodSelector
        periodKind={applied.periodKind}
        startDate={applied.startDate}
        endDate={applied.endDate}
        todayIso={todayIsoInTimeZone(report.timeZone)}
        branches={visibleBranches}
        scope={applied.scope}
        currentBranchId={applied.branchId}
      />

      {/* Stated once, prominently, and repeated in every export. The
          application records money coming in and nothing going out, so any
          reading of these figures as profit would be wrong. */}
      <p className="border-l-2 border-ink bg-sand/40 px-3 py-2.5 text-[11.5px] leading-relaxed text-mute">
        <span className="font-bold text-ink">Revenue recorded by MyFitDesk.</span> These are payments
        collected from members. MyFitDesk does not record gym expenses, so nothing here is profit,
        margin or cash flow.
      </p>

      {!report.hasData ? (
        <EmptyPeriod report={report} />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {/* Net, not gross. `totalMinor` is what the period collected
                (including payments refunded later, so a closed month never
                changes); refunds are subtracted here, in the period they
                actually happened. Showing gross as "revenue" would overstate
                it — the refund note makes the difference explicit rather than
                leaving the owner to wonder why the figure moved. */}
            <SummaryCard
              label={report.revenue.refundedMinor > 0 ? "Net revenue" : "Total revenue"}
              value={money(report.revenue.netMinor)}
              hint={
                report.revenue.refundedMinor > 0
                  ? `${money(report.revenue.totalMinor)} collected less ${money(report.revenue.refundedMinor)} refunded`
                  : undefined
              }
              comparison={report.revenue.comparison}
              comparisonLabel={report.period.previous.label}
              emphasis
            />
            <SummaryCard
              label="Successful payments"
              value={String(report.revenue.transactions)}
              comparison={report.revenue.transactionsComparison}
              comparisonLabel={report.period.previous.label}
            />
            <SummaryCard
              label="Average per payment"
              value={money(report.revenue.averageMinor)}
              comparison={report.revenue.averageComparison}
              comparisonLabel={report.period.previous.label}
            />
            <SummaryCard
              label="Awaiting confirmation"
              value={money(report.outstanding.pendingMinor)}
              hint={
                report.outstanding.pendingCount === 0
                  ? "Nothing waiting to be confirmed."
                  : `${report.outstanding.pendingCount} payment${
                      report.outstanding.pendingCount === 1 ? "" : "s"
                    } — not counted in revenue.`
              }
            />
          </section>

          {membership ? (
            <section className="flex flex-col gap-2.5">
              <h2 className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                Membership revenue
              </h2>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <SummaryCard
                  label="From memberships"
                  value={money(membership.revenueMinor)}
                  comparison={membership.comparison}
                  comparisonLabel={report.period.previous.label}
                />
                <SummaryCard
                  label="Membership payments"
                  value={String(membership.transactions)}
                  hint={`Average ${money(membership.averageMinor)} per payment.`}
                />
                {/* The count and the amount deliberately measure different
                    things: the count is terms that *started* in this period,
                    the amount is money *paid* in it (see
                    fetchTermsStartedInPeriod). Paying a renewal ahead is
                    normal here — renewals chain onto the end of a live term —
                    so a period routinely collects renewal money for terms that
                    begin later. The wording has to say which is which, or the
                    pair reads as a contradiction ("Renewals 0 · ₹8,400
                    collected"). */}
                <SummaryCard
                  label="New memberships"
                  value={String(membership.startedNew)}
                  hint={`Started in this period. ${money(membership.newRevenueMinor)} collected from first memberships, whenever they start.`}
                />
                <SummaryCard
                  label="Renewals"
                  value={String(membership.startedRenewal)}
                  hint={`Started in this period. ${money(membership.renewalRevenueMinor)} collected from renewals, whenever they start.`}
                />
              </div>
            </section>
          ) : null}

          <InsightsPanel insights={report.insights} />

          <RevenueTrendChart
            points={report.trend}
            currency={report.currency}
            periodLabel={report.period.label}
            previousLabel={report.period.previous.label}
            granularity={report.period.granularity}
          />

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <BreakdownChart
              eyebrow="Revenue breakdown"
              title="Where the revenue came from"
              description="Memberships against everything else recorded on this branch."
              slices={report.sources}
              currency={report.currency}
              totalLabel="Total revenue"
              emptyMessage="No revenue to break down in this period."
              footnote="This gym doesn't record add-ons or product sales, so anything not tied to a membership is grouped as “Other payments”."
            />

            {membership && membership.transactions > 0 ? (
              <BreakdownChart
                eyebrow="Acquisition vs retention"
                title="New members vs renewals"
                description="Membership revenue split by whether the member was paying for their first term or a later one."
                slices={newVsRenewal}
                currency={report.currency}
                totalLabel="Membership revenue"
                emptyMessage="No membership payments in this period."
              />
            ) : null}

            <StatusColumns
              statuses={report.statuses}
              currency={report.currency}
              emptyMessage="No payments were recorded in this period."
            />

            <BreakdownChart
              eyebrow="Payment methods"
              title="How members paid"
              description="Successful payments only."
              slices={report.methods}
              currency={report.currency}
              totalLabel="Collected"
              emptyMessage="No successful payments in this period."
            />

            {report.plans.length > 0 ? (
              <BreakdownChart
                eyebrow="Top revenue sources"
                title="Revenue by plan"
                description="Which plans members actually paid for in this period."
                slices={report.plans.slice(0, 6)}
                currency={report.currency}
                totalLabel="Membership revenue"
                emptyMessage="No membership payments in this period."
                footnote={
                  report.plans.length > 6
                    ? `Showing the top 6 of ${report.plans.length} plans — the full list is in the CSV export.`
                    : undefined
                }
              />
            ) : null}

            {report.branches.length > 1 ? (
              <BreakdownChart
                eyebrow="Branches"
                title="Revenue by branch"
                description="Consolidated across every branch you can see."
                slices={report.branches}
                currency={report.currency}
                totalLabel="Total revenue"
                emptyMessage="No branch revenue in this period."
              />
            ) : null}
          </div>

          <p className="text-[10.5px] leading-relaxed text-mute2">
            Revenue counts payments recorded as succeeded. Dates and daily boundaries are evaluated
            in {report.timeZone}
            {report.scope.isAllBranches && visibleBranches.length > 1
              ? " — your gym's default timezone, since a consolidated report spans branches that may keep different ones."
              : "."}
          </p>
        </>
      )}
    </div>
  );
}

/**
 * The no-data state. Distinguishes "this gym has never recorded a payment"
 * from "this particular period was quiet" — they need different next steps,
 * and neither is served by a page of ₹0 cards.
 */
function EmptyPeriod({
  report,
}: {
  report: { hasAnyHistory: boolean; period: { label: string }; scope: { label: string } };
}) {
  return (
    <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
      <span className="font-display text-base">
        {report.hasAnyHistory
          ? "No financial transactions were recorded during this period"
          : "No financial history yet"}
      </span>
      <p className="max-w-sm text-[12px] leading-relaxed text-mute">
        {report.hasAnyHistory
          ? `Nothing was recorded for ${report.scope.label} in ${report.period.label}. Try a longer period, or check another branch.`
          : "Once you record your first payment, this page will show revenue trends, comparisons and insights for whichever period you pick."}
      </p>
    </div>
  );
}
