import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { formatShare } from "@/features/reports/format";
import { periodInstantRange } from "@/features/reports/queries";
import type { ResolvedPeriod } from "@/features/reports/period";
import type { FinancialReport } from "@/features/reports/types";
import { paymentDateLabel } from "@/features/payments/format-payment-date";
import { methodLabel } from "@/features/payments/method-label";
import {
  listOutstandingDues,
  listRefunds,
  listPaymentsForReportTable,
} from "@/features/payments/queries";
import {
  listBranchTransactions,
  getStockMovementSummary,
  getProductSalesBreakdown,
  listProducts,
} from "@/features/inventory/queries";
import { getExpiringSoon, getLapsedSummary, getOverviewStats } from "@/features/dashboard/queries";
import { listPlans, countActiveSubscriptionsByPlan } from "@/features/plans/queries";
import { listExpenses } from "@/features/expenses/queries";
import { getBranchComparison, getTransactionLedger } from "./queries";
import { categoryForReport, findReportName, type ReportId } from "./catalog";
import type { KpiCard, ReportView } from "./types";

/**
 * Turns a report id into the `{ banner?, kpis, section?, table }` shape the
 * generic Financial Reports page renders — one function per report, each
 * pulling from `getFinancialReport()`'s already-computed `report` where that
 * covers it, and from the targeted queries above where it doesn't (see
 * plan.md-adjacent doc: `[[peaceful-growing-turtle]]` plan for the full
 * per-report data-source mapping). Revenue Report is not handled here — see
 * the page's own comment for why it keeps the existing chart-rich rendering.
 */

export type ReportViewParams = {
  reportId: ReportId;
  organizationId: string;
  branchId: string | null;
  branchName: string;
  /** Every branch the caller can see — used only by Branch Comparison,
   * which spans branches regardless of the page's own branch/scope filter. */
  branches: { id: string; name: string; timezone: string }[];
  gymId: string | null;
  timeZone: string;
  currency: string;
  period: ResolvedPeriod;
  todayIso: string;
  /** Already computed by `loadFinancialReport` for this period/branch/scope
   * — every report below reuses whatever slice of it applies rather than
   * re-querying payments from scratch. */
  report: FinancialReport;
  page: number;
  pageSize: number;
};

function money(minor: number, currency: string): string {
  return formatMinor(minor, currency);
}

function isoDateLabel(iso: string): string {
  return new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function base(reportId: ReportId): { id: ReportId; name: string; categoryId: ReportView["categoryId"] } {
  return { id: reportId, name: findReportName(reportId), categoryId: categoryForReport(reportId).id };
}

export async function getReportView(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { reportId } = params;
  switch (reportId) {
    case "payment-collections":
      return buildPaymentCollections(supabase, params);
    case "payment-methods":
      return buildPaymentMethods(params);
    case "outstanding-dues":
      return buildOutstandingDues(supabase, params);
    case "refunds-adjustments":
      return buildRefunds(supabase, params);
    case "membership-revenue":
      return buildMembershipRevenue(params);
    case "new-vs-renewals":
      return buildNewVsRenewals(params);
    case "plan-performance":
      return buildPlanPerformance(supabase, params);
    case "expiring-churn":
      return buildExpiringChurn(supabase, params);
    case "product-sales":
      return buildProductSales(supabase, params);
    case "inventory-valuation":
      return buildInventoryValuation(supabase, params);
    case "stock-movement":
      return buildStockMovement(supabase, params);
    case "expense-report":
      return buildExpenseReport(supabase, params);
    case "expense-categories":
      return buildExpenseCategories(params);
    case "profit-loss":
      return buildProfitLoss(params);
    case "branch-comparison":
      return buildBranchComparison(supabase, params);
    case "transaction-ledger":
      return buildTransactionLedger(supabase, params);
    case "account-summary":
      return buildAccountSummary(params);
    case "revenue-report":
      // The page never routes here — Revenue Report renders the existing
      // chart-rich FinancialReport UI directly. Kept as an exhaustive-switch
      // safety net, not a real path.
      throw new Error("Revenue Report is rendered directly from FinancialReport, not getReportView.");
  }
}

// ---------------------------------------------------------------------------
// Revenue & Payments
// ---------------------------------------------------------------------------

async function buildPaymentCollections(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { report, branchId, timeZone, currency, period, page, pageSize } = params;

  if (!branchId) return emptyView(params, "Pick a branch to see recorded payments.");

  const range = periodInstantRange(period, timeZone);
  const { rows, total } = await listPaymentsForReportTable(
    supabase,
    params.organizationId,
    branchId,
    range,
    ["succeeded"],
    page,
    pageSize,
  );

  const busiest = [...report.trend].sort((a, b) => b.revenueMinor - a.revenueMinor)[0];
  const busiestUnit = report.period.granularity;

  const kpis: KpiCard[] = [
    {
      label: "Collected this period",
      value: money(report.revenue.totalMinor, currency),
      hint: `${report.revenue.transactions} payment${report.revenue.transactions === 1 ? "" : "s"} in ${report.period.label}.`,
    },
    {
      label: "Successful",
      value: String(report.revenue.transactions),
      comparison: report.revenue.transactionsComparison,
      comparisonLabel: report.period.previous.label,
    },
    {
      label: "Pending confirmation",
      value: money(report.outstanding.pendingMinor, currency),
      hint:
        report.outstanding.pendingCount === 0
          ? "Nothing waiting."
          : `${report.outstanding.pendingCount} payment${report.outstanding.pendingCount === 1 ? "" : "s"}.`,
    },
    busiest && busiest.revenueMinor > 0
      ? { label: `Busiest ${busiestUnit}`, value: busiest.fullLabel, hint: money(busiest.revenueMinor, currency) }
      : { label: `Busiest ${busiestUnit}`, value: "—", hint: "Nothing collected yet this period." },
  ];

  return {
    ...base(params.reportId),
    kpis,
    table: {
      title: "Recent payments",
      note: "Newest first. Open a payment on the Payments screen for its full receipt.",
      searchPlaceholder: "Search member or receipt…",
      columns: [
        { key: "receipt", label: "Receipt" },
        { key: "member", label: "Member" },
        { key: "date", label: "Date", align: "right" },
        { key: "method", label: "Method", align: "right" },
        { key: "amount", label: "Amount", align: "right" },
      ],
      dateColumnKey: "date",
      rows: rows.map((r) => ({
        receipt: r.invoiceNumber ?? "—",
        member: r.memberName,
        date: paymentDateLabel(r.paidAt, timeZone, true),
        method: methodLabel(r.method),
        amount: money(r.amountMinor, r.currency),
      })),
      emptyMessage: "No successful payments in this period.",
      pagination: { total, page, pageSize, unit: "payments" },
    },
  };
}

function buildPaymentMethods(params: ReportViewParams): ReportView {
  const { report, currency } = params;
  const top = report.methods[0];
  const totalMinor = report.methods.reduce((sum, m) => sum + m.amountMinor, 0);
  const cash = report.methods.find((m) => m.key === "cash");
  const digitalMinor = totalMinor - (cash?.amountMinor ?? 0);

  const kpis: KpiCard[] = top
    ? [
        {
          label: "Top method",
          value: top.label,
          hint: `${money(top.amountMinor, currency)} collected · ${top.count} of ${report.revenue.transactions} payments.`,
        },
        { label: "Methods in use", value: String(report.methods.length) },
        {
          label: "Digital share",
          value: formatShare(totalMinor === 0 ? 0 : digitalMinor / totalMinor),
          hint: "UPI, card and bank transfer combined.",
        },
        { label: "Cash collected", value: money(cash?.amountMinor ?? 0, currency) },
      ]
    : [{ label: "Top method", value: "—", hint: "No successful payments in this period." }];

  return {
    ...base(params.reportId),
    kpis,
    table: {
      title: "Collection by method",
      note: "Useful before a cash reconciliation.",
      searchPlaceholder: "Search methods…",
      columns: [
        { key: "method", label: "Method" },
        { key: "payments", label: "Payments", align: "right" },
        { key: "collected", label: "Collected", align: "right" },
        { key: "share", label: "Share", align: "right" },
        { key: "avg", label: "Avg per payment", align: "right" },
      ],
      rows: report.methods.map((m) => ({
        method: m.label,
        payments: String(m.count),
        collected: money(m.amountMinor, currency),
        share: formatShare(m.share),
        avg: money(Math.round(m.amountMinor / m.count), currency),
      })),
      emptyMessage: "No successful payments in this period.",
      footer: `${report.methods.length} method${report.methods.length === 1 ? "" : "s"} · ${money(totalMinor, currency)} total`,
      pagination: singlePagePagination(report.methods.length, "methods"),
    },
  };
}

async function buildOutstandingDues(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { branchId, timeZone, currency, todayIso, page, pageSize } = params;
  if (!branchId) return emptyView(params, "Pick a branch to see outstanding dues.");

  const { rows, total, totalAmountMinor } = await listOutstandingDues(
    supabase,
    params.organizationId,
    branchId,
    timeZone,
    todayIso,
    page,
    pageSize,
  );

  const overdue30 = rows.filter((r) => r.daysOutstanding >= 30);
  const oldest = rows[0];

  return {
    ...base(params.reportId),
    banner: {
      title: "Owed as of today.",
      body: "This list is not limited to the selected period — a due doesn't stop being owed because the calendar page changed. Branch scope still applies.",
    },
    kpis: [
      {
        label: "Total outstanding",
        value: money(totalAmountMinor, currency),
        hint: `Owed by ${total} payment${total === 1 ? "" : "s"} as of today.`,
      },
      { label: "Payments with dues", value: String(total) },
      {
        label: "Overdue 30+ days",
        value: money(overdue30.reduce((s, r) => s + r.amountMinor, 0), currency),
        hint: overdue30.length > 0 ? "Worth a reminder call." : "None yet.",
      },
      oldest
        ? { label: "Oldest due", value: `${oldest.daysOutstanding} days`, hint: `${oldest.memberName} · ${money(oldest.amountMinor, currency)}` }
        : { label: "Oldest due", value: "—" },
    ],
    table: {
      title: "Payments awaiting confirmation",
      note: "Sorted by how long the payment has been outstanding.",
      searchPlaceholder: "Search members…",
      columns: [
        { key: "member", label: "Member" },
        { key: "plan", label: "Plan" },
        { key: "since", label: "Due since", align: "right" },
        { key: "days", label: "Days", align: "right" },
        { key: "amount", label: "Amount", align: "right" },
      ],
      dateColumnKey: "since",
      rows: rows.map((r) => ({
        member: r.memberName,
        plan: r.planName ?? "—",
        since: paymentDateLabel(r.paidAt, timeZone, true),
        days: String(r.daysOutstanding),
        amount: money(r.amountMinor, r.currency),
      })),
      emptyMessage: "Nothing outstanding on this branch.",
      pagination: { total, page, pageSize, unit: "payments" },
    },
  };
}

async function buildRefunds(supabase: SupabaseClient<Database>, params: ReportViewParams): Promise<ReportView> {
  const { report, branchId, timeZone, currency, period, page, pageSize } = params;
  if (!branchId) return emptyView(params, "Pick a branch to see refunds.");

  const range = periodInstantRange(period, timeZone);
  const { rows, total } = await listRefunds(supabase, params.organizationId, branchId, range, page, pageSize);
  const share = report.revenue.totalMinor === 0 ? 0 : report.revenue.refundedMinor / report.revenue.totalMinor;

  return {
    ...base(params.reportId),
    kpis: [
      {
        label: "Refunded this period",
        value: money(report.revenue.refundedMinor, currency),
        hint: `${report.revenue.refunds} refund${report.revenue.refunds === 1 ? "" : "s"} · ${formatShare(share)} of collected revenue.`,
      },
      { label: "Refunds issued", value: String(report.revenue.refunds) },
      {
        label: "Net impact",
        value: `−${money(report.revenue.refundedMinor, currency)}`,
        hint: "Deducted from recorded revenue.",
      },
    ],
    table: {
      title: "Refunds",
      note: 'Every payment marked refunded in this period. This schema has no separate "manual adjustment" type — any change to a recorded payment shows here.',
      searchPlaceholder: "Search receipts…",
      columns: [
        { key: "reference", label: "Reference" },
        { key: "member", label: "Member" },
        { key: "date", label: "Refunded", align: "right" },
        { key: "method", label: "Method", align: "right" },
        { key: "amount", label: "Amount", align: "right" },
      ],
      dateColumnKey: "date",
      rows: rows.map((r) => ({
        reference: r.invoiceNumber ?? "—",
        member: r.memberName,
        date: paymentDateLabel(r.refundedAt, timeZone, true),
        method: methodLabel(r.method),
        amount: `−${money(r.amountMinor, r.currency)}`,
      })),
      emptyMessage: "No refunds in this period.",
      pagination: { total, page, pageSize, unit: "refunds" },
    },
  };
}

// ---------------------------------------------------------------------------
// Memberships
// ---------------------------------------------------------------------------

function buildMembershipRevenue(params: ReportViewParams): ReportView {
  const { report, currency } = params;
  const m = report.membership;

  if (!m) {
    return {
      ...base(params.reportId),
      kpis: [{ label: "Membership revenue", value: money(0, currency), hint: "No membership payments in this period." }],
      table: emptyTable("Revenue by plan", "Search plans…", "No membership payments in this period."),
    };
  }

  return {
    ...base(params.reportId),
    kpis: [
      { label: "Membership revenue", value: money(m.revenueMinor, currency), comparison: m.comparison, comparisonLabel: report.period.previous.label },
      { label: "Membership payments", value: String(m.transactions), hint: `Average ${money(m.averageMinor, currency)} per payment.` },
      { label: "New memberships", value: String(m.startedNew), hint: `${money(m.newRevenueMinor, currency)} collected.` },
      { label: "Renewals", value: String(m.startedRenewal), hint: `${money(m.renewalRevenueMinor, currency)} collected.` },
    ],
    table: {
      title: "Revenue by plan",
      note: "Which plans members actually paid for in this period.",
      searchPlaceholder: "Search plans…",
      columns: [
        { key: "plan", label: "Plan" },
        { key: "payments", label: "Payments", align: "right" },
        { key: "collected", label: "Collected", align: "right" },
        { key: "share", label: "Share", align: "right" },
        { key: "avg", label: "Avg per payment", align: "right" },
      ],
      rows: report.plans.map((p) => ({
        plan: p.label,
        payments: String(p.count),
        collected: money(p.amountMinor, currency),
        share: formatShare(p.share),
        avg: money(Math.round(p.amountMinor / p.count), currency),
      })),
      emptyMessage: "No membership payments in this period.",
      footer: `${report.plans.length} plan${report.plans.length === 1 ? "" : "s"} · ${money(m.revenueMinor, currency)} total`,
      pagination: singlePagePagination(report.plans.length, "plans"),
    },
  };
}

function buildNewVsRenewals(params: ReportViewParams): ReportView {
  const { report, currency } = params;
  const m = report.membership;
  const startedTotal = (m?.startedNew ?? 0) + (m?.startedRenewal ?? 0);
  const renewalRate = startedTotal === 0 ? null : (m?.startedRenewal ?? 0) / startedTotal;

  return {
    ...base(params.reportId),
    kpis: [
      { label: "New memberships", value: String(m?.startedNew ?? 0), hint: `${money(m?.newRevenueMinor ?? 0, currency)} collected from first-time members.` },
      { label: "Renewals", value: String(m?.startedRenewal ?? 0), hint: `${money(m?.renewalRevenueMinor ?? 0, currency)} collected.` },
      { label: "Renewal rate", value: renewalRate === null ? "—" : formatShare(renewalRate), hint: renewalRate === null ? "No memberships started in this period." : `${m?.startedRenewal ?? 0} of ${startedTotal} memberships started.` },
      { label: "New member value", value: m && m.newTransactions > 0 ? money(Math.round(m.newRevenueMinor / m.newTransactions), currency) : "—", hint: "Average first payment." },
    ],
    table: {
      title: "New vs renewals this period",
      note: 'Split by whether the membership that started was a member’s first ever, or a later one — see "New vs Renewals" in the plan for why this isn’t a fabricated month-by-month trend.',
      searchPlaceholder: "Search…",
      columns: [
        { key: "kind", label: "" },
        { key: "count", label: "Memberships started", align: "right" },
        { key: "revenue", label: "Revenue", align: "right" },
      ],
      rows: [
        { kind: "New members", count: String(m?.startedNew ?? 0), revenue: money(m?.newRevenueMinor ?? 0, currency) },
        { kind: "Renewals", count: String(m?.startedRenewal ?? 0), revenue: money(m?.renewalRevenueMinor ?? 0, currency) },
      ],
      emptyMessage: "No memberships started in this period.",
      pagination: singlePagePagination(2, "rows"),
    },
  };
}

async function buildPlanPerformance(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { report, currency, gymId } = params;
  if (!gymId) return emptyView(params, "No plans to show yet.");

  const [plans, activeByPlanId] = await Promise.all([
    listPlans(supabase, params.organizationId, gymId),
    countActiveSubscriptionsByPlan(supabase, params.organizationId),
  ]);

  const revenueByName = new Map(report.plans.map((p) => [p.label, p]));
  const best = report.plans[0];

  return {
    ...base(params.reportId),
    kpis: [
      best
        ? { label: "Best performing plan", value: best.label, hint: `${money(best.amountMinor, currency)} from ${best.count} payment${best.count === 1 ? "" : "s"} this period.` }
        : { label: "Best performing plan", value: "—", hint: "No membership payments in this period." },
      { label: "Plans on sale", value: String(plans.filter((p) => p.status === "active").length) },
      { label: "Plans in catalogue", value: String(plans.length) },
    ],
    table: {
      title: "Plan scorecard",
      note: "Revenue this period and active-member headcount per plan, org-wide (active members aren't split per branch in this schema). Renewal rate per plan isn't computed here — no reliable real figure for it exists yet.",
      searchPlaceholder: "Search plans…",
      columns: [
        { key: "plan", label: "Plan" },
        { key: "price", label: "Price", align: "right" },
        { key: "active", label: "Active members", align: "right" },
        { key: "revenue", label: "Revenue", align: "right" },
      ],
      rows: plans.map((p) => ({
        plan: p.name,
        price: money(p.list_price_minor, p.currency),
        active: String(activeByPlanId.get(p.id) ?? 0),
        revenue: money(revenueByName.get(p.name)?.amountMinor ?? 0, currency),
      })),
      emptyMessage: "No plans in the catalogue yet.",
      footer: `${plans.length} plan${plans.length === 1 ? "" : "s"}`,
      pagination: singlePagePagination(plans.length, "plans"),
    },
  };
}

async function buildExpiringChurn(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { branchId, timeZone, page, pageSize } = params;
  if (!branchId) return emptyView(params, "Pick a branch to see expiring memberships.");

  const [expiring, lapsed, overview] = await Promise.all([
    getExpiringSoon(supabase, params.organizationId, branchId, timeZone, Math.max(pageSize, 25)),
    getLapsedSummary(supabase, params.organizationId, branchId, timeZone),
    getOverviewStats(supabase, params.organizationId, branchId, timeZone),
  ]);

  const lapseBase = overview.activeMembers + lapsed.total;
  const lapseRate = lapseBase === 0 ? null : lapsed.total / lapseBase;
  const visibleRows = expiring.slice((page - 1) * pageSize, page * pageSize);

  return {
    ...base(params.reportId),
    kpis: [
      { label: "Expiring in 7 days", value: String(expiring.length), hint: "Live memberships ending within a week." },
      { label: "Lapsed in last 30 days", value: String(lapsed.last30Days) },
      { label: "Lapsed, never since renewed", value: String(lapsed.total) },
      {
        label: "Lapse rate",
        value: lapseRate === null ? "—" : formatShare(lapseRate),
        hint: lapseRate === null ? "No active or lapsed members yet." : "Lapsed ÷ (active + lapsed) members.",
      },
    ],
    table: {
      title: "Memberships expiring soon",
      note: "Call list for the front desk, soonest first.",
      searchPlaceholder: "Search members…",
      columns: [
        { key: "member", label: "Member" },
        { key: "plan", label: "Plan" },
        { key: "expires", label: "Expires", align: "right" },
        { key: "days", label: "Days left", align: "right" },
      ],
      dateColumnKey: "expires",
      rows: visibleRows.map((r) => ({
        member: r.name,
        plan: r.plan,
        expires: isoDateLabel(r.endsOn),
        days: String(r.daysLeft),
      })),
      emptyMessage: "Nothing expiring in the next 7 days.",
      pagination: { total: expiring.length, page, pageSize, unit: "memberships" },
    },
  };
}

// ---------------------------------------------------------------------------
// Sales & Inventory
// ---------------------------------------------------------------------------

async function buildProductSales(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { report, branchId, currency, period } = params;
  if (!branchId) return emptyView(params, "Pick a branch to see product sales.");

  const rows = await getProductSalesBreakdown(supabase, params.organizationId, branchId, period.startDate, period.endDate);
  const p = report.product;
  const best = rows[0];

  return {
    ...base(params.reportId),
    banner: {
      title: "Product sales come from Inventory.",
      body: "Sales and returns appear on their recorded sale or refund dates. Figures are net of returns and GST. Stock write-offs appear in Stock Movement and reduce net profit.",
    },
    kpis: p
      ? [
          { label: "Product revenue", value: money(p.revenueMinor, currency), comparison: p.comparison, comparisonLabel: report.period.previous.label },
          { label: "Net units sold", value: String(p.unitsSold), hint: `Across ${p.transactions} sale${p.transactions === 1 ? "" : "s"}.` },
          best ? { label: "Best seller", value: best.productName, hint: `${best.unitsSold} unit${best.unitsSold === 1 ? "" : "s"} · ${money(best.revenueMinor, currency)}` } : { label: "Best seller", value: "—" },
          { label: "Gross margin", value: money(p.grossProfitMinor, currency), hint: "Based on recorded cost price." },
        ]
      : [{ label: "Product revenue", value: money(0, currency), hint: "No product sales recorded for this gym yet." }],
    table: {
      title: "Sales by product",
      note: "Net units, revenue and margin after returns, excluding GST.",
      searchPlaceholder: "Search products…",
      columns: [
        { key: "product", label: "Product" },
        { key: "units", label: "Units", align: "right" },
        { key: "revenue", label: "Revenue", align: "right" },
        { key: "cost", label: "Cost", align: "right" },
        { key: "margin", label: "Margin", align: "right" },
      ],
      rows: rows.map((r) => ({
        product: r.productName,
        units: String(r.unitsSold),
        revenue: money(r.revenueMinor, currency),
        cost: money(r.costMinor, currency),
        margin: money(r.marginMinor, currency),
      })),
      emptyMessage: "No product sales in this period.",
      footer: rows.length > 0 ? `${rows.length} product${rows.length === 1 ? "" : "s"} sold` : undefined,
      pagination: singlePagePagination(rows.length, "products"),
    },
  };
}

async function buildInventoryValuation(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { report, branchId, currency } = params;
  if (!branchId) return emptyView(params, "Pick a branch to see inventory.");

  const products = await listProducts(supabase, params.organizationId, branchId, "all");
  const inv = report.inventory;

  return {
    ...base(params.reportId),
    kpis: inv
      ? [
          { label: "Inventory value", value: money(inv.valueMinor, currency), hint: "At recorded cost price, current stock." },
          { label: "Total products", value: String(inv.totalProducts) },
          { label: "Low stock", value: String(inv.lowStockCount) },
          { label: "Expiring within 30 days", value: String(inv.expiringCount) },
          { label: "Expired stock", value: String(inv.expiredCount ?? 0) },
        ]
      : [{ label: "Inventory value", value: money(0, currency), hint: "No products added to Inventory yet." }],
    table: {
      title: "Stock on hand",
      note: "Valuation per product at recorded cost — a current snapshot, not scoped to the selected period.",
      searchPlaceholder: "Search products…",
      columns: [
        { key: "product", label: "Product" },
        { key: "stock", label: "In stock", align: "right" },
        { key: "cost", label: "Cost each", align: "right" },
        { key: "value", label: "Value", align: "right" },
        { key: "status", label: "Status", align: "right" },
      ],
      rows: products.map((p) => ({
        product: p.name,
        stock: String(p.current_stock),
        cost: money(p.average_cost_minor, p.currency),
        value: money(p.current_stock * p.average_cost_minor, p.currency),
        status: [p.status === "inactive" ? "Archived" : null, p.expired_stock > 0 ? `${p.expired_stock} expired` : null, p.expiring_stock > 0 ? `${p.expiring_stock} expiring` : null, p.status === "active" && p.sellable_stock <= p.low_stock_threshold ? "Low sellable stock" : null].filter(Boolean).join(" · ") || "In stock",
      })),
      emptyMessage: "No products in Inventory yet.",
      footer: products.length > 0 ? `${products.length} product${products.length === 1 ? "" : "s"} · ${money(inv?.valueMinor ?? 0, currency)} at cost` : undefined,
      pagination: singlePagePagination(products.length, "products"),
    },
  };
}

async function buildStockMovement(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { branchId, timeZone, currency, period, page, pageSize } = params;
  if (!branchId) return emptyView(params, "Pick a branch to see stock movement.");

  const range = periodInstantRange(period, timeZone);
  const [summary, { rows, total }] = await Promise.all([
    getStockMovementSummary(supabase, params.organizationId, branchId, range),
    listBranchTransactions(supabase, params.organizationId, branchId, range, page, pageSize),
  ]);

  return {
    ...base(params.reportId),
    kpis: [
      { label: "Net movement", value: `${summary.netUnits >= 0 ? "+" : ""}${summary.netUnits} units`, hint: "Sales and write-offs against restocks this period." },
      { label: "Restocked", value: `${summary.restockedUnits} units`, hint: money(summary.restockedValueMinor, currency) },
      { label: "Sold", value: `${summary.soldUnits} units`, hint: money(summary.soldValueMinor, currency) },
      { label: "Written off", value: `${summary.writtenOffUnits} units`, hint: money(summary.writtenOffValueMinor, currency) },
    ],
    table: {
      title: "Movement log",
      note: "Every change to stock levels in this period, newest first.",
      searchPlaceholder: "Search products…",
      columns: [
        { key: "date", label: "Date" },
        { key: "product", label: "Product" },
        { key: "type", label: "Type", align: "right" },
        { key: "change", label: "Change", align: "right" },
      ],
      dateColumnKey: "date",
      rows: rows.map((r) => ({
        date: paymentDateLabel(r.created_at, timeZone, true),
        product: r.product?.name ?? "Unknown product",
        type: movementTypeLabel(r.transaction_type),
        change: `${r.quantity_change >= 0 ? "+" : ""}${r.quantity_change}`,
      })),
      emptyMessage: "No stock movement in this period.",
      pagination: { total, page, pageSize, unit: "entries" },
    },
  };
}

function movementTypeLabel(type: string): string {
  if (type === "purchase") return "Restock";
  if (type === "sale") return "Sale";
  if (type === "adjustment") return "Adjustment";
  if (type === "damaged") return "Damaged";
  if (type === "expired") return "Expired";
  if (type === "return") return "Return";
  return type;
}

// ---------------------------------------------------------------------------
// Expenses & Profit
// ---------------------------------------------------------------------------

async function buildExpenseReport(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { report, branchId, currency, period, page, pageSize } = params;
  if (!branchId) return emptyView(params, "Pick a branch to see expenses.");

  // `listExpenses` has no `.range()` support of its own (it's a bounded,
  // capped fetch everywhere else it's used) — paged here in memory, the
  // same "fetch bounded, slice for the page" pattern `listOutstandingDues`
  // and `getTransactionLedger` already use, so every KPI below still sees
  // the whole period's expenses while the table shows one page at a time.
  const allRows = await listExpenses(supabase, params.organizationId, branchId, { fromIso: period.startDate, toIso: period.endDate }, 500);
  const largest = allRows.reduce((max, r) => (r.total_amount_minor > (max?.total_amount_minor ?? -1) ? r : max), allRows[0]);
  const recurringMinor = allRows.filter((r) => r.is_recurring_generated).reduce((s, r) => s + r.total_amount_minor, 0);
  const rows = allRows.slice((page - 1) * pageSize, page * pageSize);

  return {
    ...base(params.reportId),
    banner: {
      title: "Expenses are entered manually.",
      body: "Only expenses recorded in the Expenses section are counted here. Anything paid outside MyFitDesk won't appear in profit figures.",
    },
    kpis: [
      { label: "Total expenses", value: money(report.expenses.totalMinor, currency), comparison: report.expenses.transactions > 0 ? report.expenses.comparison : undefined, comparisonLabel: report.period.previous.label, hint: `${report.expenses.transactions} entr${report.expenses.transactions === 1 ? "y" : "ies"} recorded.` },
      largest ? { label: "Largest expense", value: money(largest.total_amount_minor, currency), hint: `${largest.category} · ${isoDateLabel(largest.expense_date)}` } : { label: "Largest expense", value: "—" },
      { label: "Recurring", value: money(recurringMinor, currency), hint: report.expenses.totalMinor === 0 ? undefined : `${formatShare(recurringMinor / report.expenses.totalMinor)} of expenses are recurring.` },
    ],
    table: {
      title: "Expense entries",
      note: "Newest first, across all categories.",
      searchPlaceholder: "Search expenses…",
      columns: [
        { key: "date", label: "Date" },
        { key: "description", label: "Description" },
        { key: "category", label: "Category" },
        { key: "paidBy", label: "Paid by", align: "right" },
        { key: "amount", label: "Amount", align: "right" },
      ],
      dateColumnKey: "date",
      rows: rows.map((r) => ({
        date: isoDateLabel(r.expense_date),
        description: r.description ?? r.vendor ?? "—",
        category: r.category,
        paidBy: r.payment_method ? methodLabel(r.payment_method) : "—",
        amount: money(r.total_amount_minor, r.currency),
      })),
      emptyMessage: "No expenses recorded in this period.",
      footer: allRows.length >= 500 ? "Capped at the first 500 entries this period." : undefined,
      pagination: { total: allRows.length, page, pageSize, unit: "entries" },
    },
  };
}

function buildExpenseCategories(params: ReportViewParams): ReportView {
  const { report, currency } = params;
  const top = report.expenses.byCategory[0];

  return {
    ...base(params.reportId),
    kpis: [
      top ? { label: "Biggest category", value: top.label, hint: `${money(top.amountMinor, currency)} · ${formatShare(top.share)} of all expenses.` } : { label: "Biggest category", value: "—" },
      { label: "Categories used", value: String(report.expenses.byCategory.length) },
      { label: "Total expenses", value: money(report.expenses.totalMinor, currency) },
    ],
    table: {
      title: "Spend by category",
      note: "Where the money went this period.",
      searchPlaceholder: "Search categories…",
      columns: [
        { key: "category", label: "Category" },
        { key: "entries", label: "Entries", align: "right" },
        { key: "amount", label: "Amount", align: "right" },
        { key: "share", label: "Share", align: "right" },
      ],
      rows: report.expenses.byCategory.map((c) => ({
        category: c.label,
        entries: String(c.count),
        amount: money(c.amountMinor, currency),
        share: formatShare(c.share),
      })),
      emptyMessage: "No expenses recorded in this period.",
      footer: `${report.expenses.byCategory.length} categor${report.expenses.byCategory.length === 1 ? "y" : "ies"} · ${money(report.expenses.totalMinor, currency)} total`,
      pagination: singlePagePagination(report.expenses.byCategory.length, "categories"),
    },
  };
}

function buildProfitLoss(params: ReportViewParams): ReportView {
  const { report, currency } = params;

  const lines: { line: string; category: string; amount: number }[] = [
    { line: "Membership & other revenue excluding GST", category: "Income", amount: report.revenue.netMinor - report.revenue.gstCollectedMinor },
  ];
  if (report.product) lines.push({ line: "Product revenue", category: "Income", amount: report.product.revenueMinor });
  if (report.product) lines.push({ line: "Cost of goods sold", category: "Expense", amount: -report.product.cogsMinor });
  if (report.profitability.inventoryLossMinor) lines.push({ line: "Inventory losses and count corrections", category: "Expense", amount: -report.profitability.inventoryLossMinor });
  for (const c of report.expenses.byCategory) {
    if (c.key.trim().toLowerCase() === "inventory purchase") continue; // already reflected in COGS above
    lines.push({ line: c.label, category: "Expense", amount: -c.amountMinor });
  }

  return {
    ...base(params.reportId),
    kpis: [
      { label: "Net profit", value: money(report.profitability.netProfitMinor, currency), hint: `Gross profit less operating expenses and inventory losses ${money(report.profitability.inventoryLossMinor ?? 0, currency)}.` },
      { label: "Gross profit", value: money(report.profitability.grossProfitMinor, currency) },
      { label: "Revenue", value: money(report.revenue.netMinor, currency), comparison: report.revenue.comparison, comparisonLabel: report.period.previous.label },
      { label: "Operating expenses", value: money(report.profitability.operatingExpensesMinor, currency), comparison: report.expenses.transactions > 0 ? report.expenses.comparison : undefined, comparisonLabel: report.period.previous.label },
    ],
    table: {
      title: "Profit & loss statement",
      note: `${report.period.label} · ${report.scope.label}.`,
      searchPlaceholder: "Search lines…",
      columns: [
        { key: "line", label: "Line" },
        { key: "category", label: "Category" },
        { key: "amount", label: "This period", align: "right" },
      ],
      rows: lines.map((l) => ({
        line: l.line,
        category: l.category,
        amount: `${l.amount < 0 ? "−" : ""}${money(Math.abs(l.amount), currency)}`,
      })),
      emptyMessage: "Nothing recorded in this period.",
      footer: `Net profit ${money(report.profitability.netProfitMinor, currency)}`,
      pagination: singlePagePagination(lines.length, "lines"),
    },
  };
}

// ---------------------------------------------------------------------------
// Branches & Accounts
// ---------------------------------------------------------------------------

async function buildBranchComparison(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { branches, currency, period } = params;
  if (branches.length === 0) return emptyView(params, "No branches to compare yet.");

  const rows = await getBranchComparison(supabase, params.organizationId, branches, period);
  const top = rows[0];
  const groupRevenue = rows.reduce((s, r) => s + r.revenueMinor, 0);
  const groupProfit = rows.reduce((s, r) => s + r.netProfitMinor, 0);

  return {
    ...base(params.reportId),
    kpis: [
      top ? { label: "Top branch", value: top.branchName, hint: `${money(top.revenueMinor, currency)} collected · ${formatShare(groupRevenue === 0 ? 0 : top.revenueMinor / groupRevenue)} of group revenue.` } : { label: "Top branch", value: "—" },
      { label: "Branches", value: String(rows.length) },
      { label: "Group revenue", value: money(groupRevenue, currency) },
      { label: "Group profit", value: money(groupProfit, currency), hint: groupRevenue === 0 ? undefined : `${formatShare(groupProfit / groupRevenue)} net margin.` },
    ],
    table: {
      title: "Branch scorecard",
      note: rows.length > 1 ? "Switch the branch filter above to drill into one." : undefined,
      searchPlaceholder: "Search branches…",
      columns: [
        { key: "branch", label: "Branch" },
        { key: "members", label: "Active members", align: "right" },
        { key: "revenue", label: "Revenue", align: "right" },
        { key: "expenses", label: "Expenses", align: "right" },
        { key: "profit", label: "Net profit", align: "right" },
      ],
      rows: rows.map((r) => ({
        branch: r.branchName,
        members: String(r.activeMembers),
        revenue: money(r.revenueMinor, currency),
        expenses: money(r.expensesMinor, currency),
        profit: money(r.netProfitMinor, currency),
      })),
      emptyMessage: "No branches to compare yet.",
      footer: `${rows.length} branch${rows.length === 1 ? "" : "es"} · ${money(groupRevenue, currency)} group revenue`,
      pagination: singlePagePagination(rows.length, "branches"),
    },
  };
}

async function buildTransactionLedger(
  supabase: SupabaseClient<Database>,
  params: ReportViewParams,
): Promise<ReportView> {
  const { report, branchId, timeZone, currency, period, page, pageSize } = params;
  if (!branchId) return emptyView(params, "Pick a branch to see the ledger.");

  const { rows, total } = await getTransactionLedger(supabase, params.organizationId, branchId, timeZone, period, page, pageSize);
  const moneyOutMinor = report.profitability.operatingExpensesMinor + report.revenue.refundedMinor;
  const inCount = rows.filter((r) => r.direction === "in").length;
  const outCount = rows.filter((r) => r.direction === "out").length;

  return {
    ...base(params.reportId),
    kpis: [
      { label: "Entries this period", value: String(total), hint: `${inCount} in, ${outCount} out on this page.` },
      { label: "Money in", value: money(report.revenue.totalMinor, currency), hint: "Payments collected, before refunds." },
      { label: "Money out", value: money(moneyOutMinor, currency), hint: "Recorded expenses plus refunds paid back." },
      { label: "Net", value: money(report.revenue.totalMinor - moneyOutMinor, currency) },
    ],
    table: {
      title: "Ledger",
      note: "Every recorded payment, refund and expense in this period, in one running list.",
      searchPlaceholder: "Search entries…",
      columns: [
        { key: "date", label: "Date" },
        { key: "entry", label: "Entry" },
        { key: "direction", label: "Direction", align: "right" },
        { key: "amount", label: "Amount", align: "right" },
      ],
      dateColumnKey: "date",
      rows: rows.map((r) => ({
        date: paymentDateLabel(r.date, timeZone, true),
        entry: r.description,
        direction: r.direction === "in" ? "In" : "Out",
        amount: `${r.direction === "out" ? "−" : ""}${money(r.amountMinor, currency)}`,
      })),
      emptyMessage: "No recorded money movement in this period.",
      pagination: { total, page, pageSize, unit: "entries" },
    },
  };
}

function buildAccountSummary(params: ReportViewParams): ReportView {
  const { report, currency } = params;
  const moneyOutMinor = report.profitability.operatingExpensesMinor + report.revenue.refundedMinor;
  const netMinor = report.revenue.totalMinor - moneyOutMinor;

  return {
    ...base(params.reportId),
    banner: {
      title: "MyFitDesk doesn't track bank, UPI or cash account balances.",
      body: "Nothing here is an account balance — it's real money in (by how it was collected) against real money out (recorded expenses and refunds). Connect a payment gateway in Settings to see gateway settlement details for individual payments.",
    },
    kpis: [
      { label: "Money in", value: money(report.revenue.totalMinor, currency), hint: "Payments collected this period, before refunds." },
      { label: "Money out", value: money(moneyOutMinor, currency), hint: "Recorded expenses plus refunds paid back." },
      { label: "Net", value: money(netMinor, currency) },
    ],
    table: {
      title: "Money in, by how it was collected",
      note: "Successful payments only, grouped by method.",
      searchPlaceholder: "Search methods…",
      columns: [
        { key: "method", label: "Method" },
        { key: "payments", label: "Payments", align: "right" },
        { key: "collected", label: "Collected", align: "right" },
        { key: "share", label: "Share", align: "right" },
      ],
      rows: report.methods.map((m) => ({
        method: m.label,
        payments: String(m.count),
        collected: money(m.amountMinor, currency),
        share: formatShare(m.share),
      })),
      emptyMessage: "No successful payments in this period.",
      pagination: singlePagePagination(report.methods.length, "methods"),
    },
  };
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** For a table whose entire list is already fetched in one shot (no natural
 * next page — Payment Methods, Plan Performance, etc.): still returns a real
 * `pagination` object, page 1 of 1, so the same always-visible Previous/Next
 * control renders everywhere, correctly disabled both ways, matching the
 * imported design. Not fake — it is an honest "there is nothing more". */
function singlePagePagination(count: number, unit: string) {
  return { total: count, page: 1, pageSize: Math.max(count, 1), unit };
}

function emptyTable(title: string, searchPlaceholder: string, emptyMessage: string) {
  return {
    title,
    searchPlaceholder,
    columns: [],
    rows: [],
    emptyMessage,
  };
}

function emptyView(params: ReportViewParams, message: string): ReportView {
  return {
    ...base(params.reportId),
    kpis: [{ label: findReportName(params.reportId), value: "—", hint: message }],
    table: emptyTable(findReportName(params.reportId), "Search…", message),
  };
}
