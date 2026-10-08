import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/Button";
import { formatMinor } from "@/core/money/format";
import { formatShare } from "@/features/reports/format";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import {
  loadFinancialReport,
  ReportAccessError,
} from "@/features/reports/service";
import {
  BreakdownChart,
  StatusColumns,
} from "@/features/reports/components/BreakdownChart";
import { DownloadReport } from "@/features/reports/components/DownloadReport";
import { InsightsPanel } from "@/features/reports/components/InsightsPanel";
import { PeriodSelector } from "@/features/reports/components/PeriodSelector";
import { RevenueTrendChart } from "@/features/reports/components/RevenueTrendChart";
import { SummaryCard } from "@/features/reports/components/SummaryCard";
import type { BreakdownSlice } from "@/features/reports/types";
import {
  findCategory,
  resolveReport,
} from "@/features/financial-reports/catalog";
import { getReportView } from "@/features/financial-reports/service";
import { ReportTable } from "@/features/financial-reports/components/ReportTable";
import { ReportTabs } from "@/features/financial-reports/components/ReportTabs";
import { ReportPendingContent } from "@/features/financial-reports/components/ReportPendingContent";
import { ReportCategoryViewTracker } from "@/features/financial-reports/components/ReportCategoryViewTracker";
import { ReportCategoryActivityBanner } from "@/features/financial-reports/components/ReportCategoryActivityBanner";
import { ExportIcon } from "@/core/ui/icons";

/**
 * Financial Reports — a categorized navigator over the money the Payments/
 * Inventory/Expenses screens each list one row at a time.
 *
 * Owner-only, and the check lives in `loadFinancialReport` rather than here,
 * so the CSV route enforces exactly the same rule. Hiding the nav item (see
 * nav-items.ts) is presentation; this is the gate.
 *
 * The sidebar's "Financial Reports" group (see dashboard/nav-list.tsx)
 * picks a *category* (`?cat=`); this page's own tab row, below, picks a
 * *report* within it (`?report=`) — matching the imported design's own split
 * between the two. Both are same-route searchParams navigations, which never
 * show this route's loading.tsx; `ReportTabs` + `ReportPendingContent` give
 * them their loading state instead (see components/NavigationPending.tsx). "Revenue Report" is the one report still rendered from
 * the existing chart-rich `FinancialReport` object almost exactly as before
 * this pass (trend chart, breakdown charts, insights) — the imported design
 * has no chart on this screen at all, but discarding real, working chart
 * work to match a flatter mockup would be a regression, not a fix, so it
 * stays for the one report that already had it. Every other report is built
 * from real, targeted queries via `getReportView` (financial-reports/
 * service.ts) into the same flat hero+KPI+table shape the design shows.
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
    cat?: string;
    report?: string;
    page?: string | string[];
    pageSize?: string | string[];
  }>;
}) {
  const sp = await searchParams;
  const branch = Array.isArray(sp.branch) ? sp.branch[0] : sp.branch;
  const category = findCategory(sp.cat);
  const activeReport = resolveReport(category, sp.report);
  const isRevenueReport = activeReport.id === "revenue-report";
  const page = Math.max(
    1,
    Number(Array.isArray(sp.page) ? sp.page[0] : sp.page) || 1,
  );
  const pageSize = Math.max(
    1,
    Number(Array.isArray(sp.pageSize) ? sp.pageSize[0] : sp.pageSize) || 25,
  );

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
          <h1 className="font-display text-2xl tracking-[-0.025em]">
            Financial Reports
          </h1>
          <p className="mx-auto max-w-sm text-[12.5px] leading-relaxed text-mute">
            {error.message}
          </p>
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

  const baseParams = new URLSearchParams();
  baseParams.set("cat", category.id);
  if (branch) baseParams.set("branch", branch);
  baseParams.set("period", applied.periodKind);
  if (applied.periodKind === "custom") {
    baseParams.set("start", applied.startDate);
    baseParams.set("end", applied.endDate);
  }
  baseParams.set("scope", applied.scope);

  const reportHref = (reportId: string) => {
    const p = new URLSearchParams(baseParams);
    p.set("report", reportId);
    return `/dashboard/reports?${p.toString()}`;
  };

  const exportParams = new URLSearchParams(baseParams);
  exportParams.set("report", activeReport.id);

  // Genuine signal this gym uses Expenses/Inventory — see insights.ts's own
  // hasCostData for why profit language is gated on this rather than shown
  // whenever revenue is non-zero.
  const hasCostData =
    report.expenses.transactions > 0 || report.product !== null || (report.profitability.inventoryLossMinor ?? 0) > 0;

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

  const reportSupabase = await createClient();
  const view = isRevenueReport
    ? null
    : await withTransientRetry(
        reportSupabase,
        (client) =>
          getReportView(client, {
            reportId: activeReport.id,
            organizationId: ctx.organization.id,
            branchId: ctx.currentBranch?.id ?? null,
            branchName: ctx.currentBranch?.name ?? "",
            branches: ctx.branches
              .filter((b) => b.status === "active")
              .map((b) => ({ id: b.id, name: b.name, timezone: b.timezone })),
            gymId: ctx.currentBranch?.gym_id ?? ctx.branches[0]?.gym_id ?? null,
            timeZone: report.timeZone,
            currency: report.currency,
            period: report.period,
            todayIso: todayIsoInTimeZone(report.timeZone),
            report,
            page,
            pageSize,
          }),
        "dashboard/reports: getReportView",
      );

  return (
    <div className="flex flex-col items-center">
      {/* Sits directly below the dashboard's own navbar/header, above the
        report title and filters — matching the reference layout, where the
        row that switches between screens is the first thing under the
        header rather than buried under the title and period picker.
        `ReportTabs` is itself `sticky top-0`, so it stays fixed to the top
        of the scrollable dashboard content while everything below slides
        underneath it, rather than scrolling away with the page. No top
        margin here on purpose — the tab bar sits flush under the header.

        Deliberately rendered as a DIRECT child of this flex column, a
        sibling of the content div below rather than wrapped in its own
        one-child container. A sticky element's containing block is its
        immediate parent's content box — wrapping it alone in a div gives
        that div a height equal to the tab bar's own height, leaving the
        sticky element zero room to stay stuck (it un-sticks after the
        first pixel of scroll and just scrolls away with the page, which is
        exactly the bug this comment is here to stop someone reintroducing).
        The parent needs to be at least as tall as the whole scrollable
        page for stickiness to hold — which this flex column already is,
        since the content div below is its other child. */}
      {category.reports.length > 1 ? (
        <ReportTabs
          tabs={category.reports.map((r) => ({
            id: r.id,
            name: r.name,
            href: reportHref(r.id),
            active: r.id === activeReport.id,
          }))}
        />
      ) : null}
      {/* pt is deliberately larger than pb: the tab bar above is a solid
        dark strip, and a top padding equal to the bottom one read as the
        eyebrow/title colliding with it. */}
      <div className="flex flex-col gap-5 px-4 pt-6 pb-5 md:px-8 md:pt-10 md:pb-8">
        {/* Marks this category "seen" for the signed-in owner once the page
          has actually mounted, clearing its sidebar badge — see the
          tracker's own comment for why not during this server render. */}
        <ReportCategoryViewTracker category={category.id} />

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
              Financial Reports · {category.name}
            </span>
            <h1 className="font-display text-2xl tracking-[-0.025em]">
              {activeReport.name}
            </h1>
            <p className="text-[11.5px] text-mute">
              {report.period.label} · {report.scope.label}
            </p>
          </div>
          {isRevenueReport ? (
            <DownloadReport
              report={report}
              csvHref={`/dashboard/reports/export?${exportParams.toString()}`}
              logoUrl={ctx.organization.logo_url}
            />
          ) : (
            <Button variant="secondary" size="sm" icon={ExportIcon} href={`/dashboard/reports/export?${exportParams.toString()}`} native>
              Export CSV
            </Button>
          )}
        </div>

        {/* Explains what the sidebar badge this owner just clicked was
          counting — see the component's own comment for why the count has
          to be snapshotted here rather than read fresh. Keyed by category so
          switching categories (?cat=) doesn't carry over the previous
          category's already-shown count. */}
        <ReportCategoryActivityBanner
          key={category.id}
          category={category.id}
        />

        <PeriodSelector
          periodKind={applied.periodKind}
          startDate={applied.startDate}
          endDate={applied.endDate}
          todayIso={todayIsoInTimeZone(report.timeZone)}
          branches={visibleBranches}
          scope={applied.scope}
          currentBranchId={applied.branchId}
        />

        <ReportPendingContent reportId={activeReport.id}>
          {isRevenueReport ? (
            <>
              {/* Stated once, prominently, and repeated in every export. Only a
              gym actually recording expenses/product sales has a real
              profit figure — see hasCostData above. */}
              <p className="border-l-2 border-ink bg-sand/40 px-3 py-2.5 text-[11.5px] leading-relaxed text-mute">
                {hasCostData ? (
                  <>
                    <span className="font-bold text-ink">
                      Revenue, cost of goods and expenses recorded by MyFitDesk.
                    </span>{" "}
                    Profit figures below come from this gym&apos;s own recorded
                    Inventory and Expenses entries — not an estimate.
                  </>
                ) : (
                  <>
                    <span className="font-bold text-ink">
                      Revenue recorded by MyFitDesk.
                    </span>{" "}
                    These are payments collected from members. No expenses or
                    product sales are recorded for this gym yet, so nothing here
                    is profit, margin or cash flow.
                  </>
                )}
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
                      label={
                        report.revenue.refundedMinor > 0
                          ? "Net revenue"
                          : "Total revenue"
                      }
                      value={money(report.revenue.netMinor)}
                      hint={
                        report.revenue.refundedMinor > 0
                          ? `${money(report.revenue.totalMinor)} collected less ${money(report.revenue.refundedMinor)} refunded`
                          : undefined
                      }
                      comparison={report.revenue.comparison}
                      comparisonLabel={report.period.previous.label}
                      hero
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
                      <div className="flex items-center gap-3">
                        <h2 className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                          Membership revenue
                        </h2>
                        <span className="h-px flex-1 bg-line" aria-hidden />
                        {report.revenue.netMinor > 0 ? (
                          <span className="whitespace-nowrap bg-hi px-2.5 py-1 text-[10.5px] font-bold text-ink">
                            {formatShare(
                              membership.revenueMinor / report.revenue.netMinor,
                            )}{" "}
                            of recorded revenue
                          </span>
                        ) : null}
                      </div>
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
                        <SummaryCard
                          label="New memberships"
                          value={String(membership.startedNew)}
                          hint={`Started in this period · ${money(membership.newRevenueMinor)} collected.`}
                        />
                        <SummaryCard
                          label="Renewals"
                          value={String(membership.startedRenewal)}
                          hint={`Started in this period · ${money(membership.renewalRevenueMinor)} collected.`}
                        />
                      </div>
                    </section>
                  ) : null}

                  {hasCostData ? (
                    <section className="flex flex-col gap-2.5">
                      <h2 className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                        Cost & profitability
                      </h2>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <SummaryCard
                          label="Cost of goods sold"
                          value={money(report.product?.cogsMinor ?? 0)}
                          hint={
                            report.product
                              ? `${report.product.unitsSold} unit${report.product.unitsSold === 1 ? "" : "s"} sold`
                              : undefined
                          }
                        />
                        <SummaryCard
                          label="Operating expenses"
                          value={money(
                            report.profitability.operatingExpensesMinor,
                          )}
                          comparison={
                            report.expenses.transactions > 0
                              ? report.expenses.comparison
                              : undefined
                          }
                          comparisonLabel={report.period.previous.label}
                        />
                        <SummaryCard
                          label="Gross profit"
                          value={money(report.profitability.grossProfitMinor)}
                        />
                        <SummaryCard
                          label="Net profit"
                          value={money(report.profitability.netProfitMinor)}
                          comparison={report.profitability.netComparison}
                          comparisonLabel={report.period.previous.label}
                          emphasis
                        />
                      </div>
                      {report.profitability.inventoryLossMinor ? <p className="text-[11px] text-mute">Inventory losses and count corrections: {money(report.profitability.inventoryLossMinor)}, deducted from net profit.</p> : null}
                      {report.gst.collectedMinor > 0 || report.gst.paidMinor > 0 ? (
                        <p className="text-[11px] leading-relaxed text-mute">
                          GST collected {money(report.gst.collectedMinor)} · GST
                          paid on purchases and expenses{" "}
                          {money(report.gst.paidMinor)} · net{" "}
                          {money(report.gst.netMinor)} — kept separate from
                          revenue and expenses above.
                        </p>
                      ) : null}
                      {report.expenses.recurringCount > 0 ? (
                        <p className="text-[11px] leading-relaxed text-mute">
                          {money(report.expenses.recurringMinor)} of expenses (
                          {report.expenses.recurringCount} entr
                          {report.expenses.recurringCount === 1 ? "y" : "ies"})
                          were generated automatically from recurring expenses.
                        </p>
                      ) : null}
                      {report.platformCosts ? (
                        <p className="text-[11px] leading-relaxed text-mute">
                          Paid to MyFitDesk this period:{" "}
                          {money(report.platformCosts.totalMinor)} (subscription{" "}
                          {money(report.platformCosts.subscriptionMinor)}, WhatsApp
                          credits{" "}
                          {money(report.platformCosts.whatsappCreditsMinor)}) —
                          across the whole gym, not deducted from profit above.
                          Record it as an expense if you want it counted.
                        </p>
                      ) : null}
                    </section>
                  ) : null}

                  {report.receivables ? (
                    <section className="flex flex-col gap-2.5">
                      <div className="flex items-center gap-3">
                        <h2 className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                          Memberships sold vs collected
                        </h2>
                        <span className="h-px flex-1 bg-line" aria-hidden />
                        {report.receivables.balanceDueMinor > 0 ? (
                          <span className="whitespace-nowrap bg-hi px-2.5 py-1 text-[10.5px] font-bold text-ink">
                            {report.receivables.termsWithBalance} with a balance due
                          </span>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <SummaryCard
                          label="Memberships started"
                          value={String(report.receivables.termsSold)}
                          hint="Starting in this period, however they were paid for."
                        />
                        <SummaryCard
                          label="Sold for"
                          value={money(report.receivables.soldMinor)}
                        />
                        <SummaryCard
                          label="Collected so far"
                          value={money(report.receivables.collectedMinor)}
                          hint="Includes money received after this period."
                        />
                        <SummaryCard
                          label="Balance due"
                          value={money(report.receivables.balanceDueMinor)}
                          hint={
                            report.receivables.balanceDueMinor === 0
                              ? "Everything sold has been paid for."
                              : "Not in revenue until it is paid."
                          }
                        />
                      </div>
                    </section>
                  ) : null}

                  {report.product ? (
                    <section className="flex flex-col gap-2.5">
                      <h2 className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                        Product sales
                      </h2>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <SummaryCard
                          label="Product revenue"
                          value={money(report.product.revenueMinor)}
                          comparison={report.product.comparison}
                          comparisonLabel={report.period.previous.label}
                        />
                        <SummaryCard
                          label="Sales"
                          value={String(report.product.transactions)}
                        />
                        <SummaryCard
                          label="Units sold"
                          value={String(report.product.unitsSold)}
                        />
                        <SummaryCard
                          label="Average sale"
                          value={money(report.product.averageMinor)}
                        />
                        <SummaryCard
                          label="Collected from sales"
                          value={money(report.product.collectedMinor)}
                          hint="After discount, GST included."
                        />
                        <SummaryCard
                          label="Discounts given"
                          value={money(report.product.discountMinor)}
                        />
                        <SummaryCard
                          label="GST on products"
                          value={money(report.product.gstMinor)}
                        />
                        <SummaryCard
                          label="Product gross profit"
                          value={money(report.product.grossProfitMinor)}
                          hint={`After ${money(report.product.cogsMinor)} cost of goods.`}
                        />
                      </div>
                      {report.product.topProducts.length > 0 ? (
                        <div className="overflow-x-auto border border-line">
                          <table className="w-full min-w-[420px] text-left text-[12px]">
                            <caption className="sr-only">Top products by revenue</caption>
                            <thead className="bg-sand/40 text-[10px] font-bold uppercase tracking-[0.12em] text-mute">
                              <tr>
                                <th scope="col" className="px-3 py-2">Top products</th>
                                <th scope="col" className="px-3 py-2 text-right">Units</th>
                                <th scope="col" className="px-3 py-2 text-right">Revenue</th>
                                <th scope="col" className="px-3 py-2 text-right">Profit</th>
                              </tr>
                            </thead>
                            <tbody>
                              {report.product.topProducts.map((p) => (
                                <tr key={p.name} className="border-t border-line">
                                  <td className="px-3 py-2 font-bold">{p.name}</td>
                                  <td className="px-3 py-2 text-right tabular-nums">{p.units}</td>
                                  <td className="px-3 py-2 text-right tabular-nums">{money(p.revenueMinor)}</td>
                                  <td className="px-3 py-2 text-right tabular-nums">{money(p.profitMinor)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                      <p className="text-[11px] leading-relaxed text-mute">
                        Together with memberships and other payments, everything
                        customers paid this period comes to{" "}
                        <span className="font-bold text-ink">
                          {money(report.combined.totalMinor)}
                        </span>
                        . Revenue above counts payments only; product sales are
                        recorded separately in Inventory.
                      </p>
                    </section>
                  ) : null}

                  {report.inventory ? (
                    <section className="flex flex-col gap-2.5">
                      <h2 className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                        Inventory on hand{" "}
                        <span className="normal-case text-mute2">
                          — current, not scoped to this period
                        </span>
                      </h2>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <SummaryCard
                          label="Products"
                          value={String(report.inventory.totalProducts)}
                        />
                        <SummaryCard
                          label="Total quantity"
                          value={String(report.inventory.totalQuantity)}
                        />
                        <SummaryCard
                          label="Inventory value"
                          value={money(report.inventory.valueMinor)}
                        />
                        <SummaryCard
                          label="Low stock"
                          value={String(report.inventory.lowStockCount)}
                          hint={
                            report.inventory.expiringCount > 0
                              ? `${report.inventory.expiringCount} expiring within 30 days`
                              : undefined
                          }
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
                      description="Memberships, other payments and product sales recorded on this branch."
                      slices={report.sources}
                      currency={report.currency}
                      totalLabel="Total collected"
                      emptyMessage="No revenue to break down in this period."
                      footnote="Payments not tied to a membership are grouped as “Other payments”. Product sales are taken from Inventory, GST included."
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
                      description="Successful payments and product sales."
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

                    {report.groups.length > 1 ? (
                      <BreakdownChart
                        eyebrow="Plan groups"
                        title="Revenue by group"
                        description="Membership revenue by the group each plan was sold under."
                        slices={report.groups}
                        currency={report.currency}
                        totalLabel="Membership revenue"
                        emptyMessage="No membership payments in this period."
                      />
                    ) : null}

                    {report.collectors.length > 1 ? (
                      <BreakdownChart
                        eyebrow="Team"
                        title="Collected by"
                        description="Successful payments by who recorded them. Online payments have no recorder."
                        slices={report.collectors}
                        currency={report.currency}
                        totalLabel="Collected"
                        emptyMessage="No successful payments in this period."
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

                    {report.expenses.byCategory.length > 0 ? (
                      <BreakdownChart
                        eyebrow="Expenses"
                        title="Expenses by category"
                        description="Recorded operating expenses for this period, by category."
                        slices={report.expenses.byCategory}
                        currency={report.currency}
                        totalLabel="Total expenses"
                        emptyMessage="No expenses recorded in this period."
                        footnote={
                          report.expenses.inventoryPurchaseCategoryMinor > 0
                            ? `${money(report.expenses.inventoryPurchaseCategoryMinor)} categorised "Inventory Purchase" is excluded from operating expenses above, to avoid double-counting cost of goods.`
                            : undefined
                        }
                      />
                    ) : null}
                  </div>

                  <p className="text-[10.5px] leading-relaxed text-mute2">
                    Revenue counts payments recorded as succeeded; product sales
                    come from Inventory and expenses from Expenses. Pending,
                    rejected and refunded payments are reported separately.
                    Dates and daily boundaries are evaluated in {report.timeZone}
                    {report.scope.isAllBranches && visibleBranches.length > 1
                      ? " — your gym's default timezone, since a consolidated report spans branches that may keep different ones."
                      : "."}
                  </p>
                </>
              )}
            </>
          ) : view ? (
            <>
              {view.banner ? (
                <div className="flex gap-3.5 bg-ink px-4 py-3.5 text-paper">
                  <span
                    className="mt-1.5 h-2 w-2 flex-shrink-0 bg-hi"
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-paper">
                      {view.banner.title}
                    </p>
                    <p className="mt-1 text-[12px] leading-relaxed text-paper/75">
                      {view.banner.body}
                    </p>
                  </div>
                </div>
              ) : null}

              <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {view.kpis.map((kpi, i) => (
                  <SummaryCard key={kpi.label} {...kpi} hero={i === 0} />
                ))}
              </section>

              {view.section ? (
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center gap-3">
                    <h2 className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                      {view.section.label}
                    </h2>
                    <span className="h-px flex-1 bg-line" aria-hidden />
                    {view.section.badge ? (
                      <span className="whitespace-nowrap bg-hi px-2.5 py-1 text-[10.5px] font-bold text-ink">
                        {view.section.badge}
                      </span>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {view.section.kpis.map((kpi) => (
                      <SummaryCard key={kpi.label} {...kpi} />
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Keyed by report so its local sort/search/date filter reset on a
              report switch instead of silently filtering the next report's
              rows — they still persist across pages of the same report. */}
              <ReportTable key={view.id} data={view.table} />

              <p className="text-[10.5px] leading-relaxed text-mute2">
                Figures reflect payments, expenses and inventory activity
                recorded in MyFitDesk for the selected period and branch. Dates
                and daily boundaries are evaluated in {report.timeZone}.
              </p>
            </>
          ) : null}
        </ReportPendingContent>
      </div>
    </div>
  );
}

/**
 * The no-data state. Distinguishes "this gym has never recorded a payment"
 * from "this particular period was quiet" — they need different next steps,
 * and neither is served by a page of ₹0 cards. Only used by Revenue Report;
 * every other report handles its own empty state inline (see service.ts).
 */
function EmptyPeriod({
  report,
}: {
  report: {
    hasAnyHistory: boolean;
    period: { label: string };
    scope: { label: string };
  };
}) {
  return (
    <EmptyState
      title={
        report.hasAnyHistory
          ? "No financial transactions were recorded during this period"
          : "No financial history yet"
      }
      body={
        report.hasAnyHistory
          ? `Nothing was recorded for ${report.scope.label} in ${report.period.label}. Try a longer period, or check another branch.`
          : "Once you record your first payment, this page will show revenue trends, comparisons and insights for whichever period you pick."
      }
      bodyClassName="max-w-sm leading-relaxed"
    />
  );
}
