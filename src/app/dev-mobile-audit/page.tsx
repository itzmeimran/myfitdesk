"use client";

/**
 * THROWAWAY mobile-audit harness — not part of the app, not linked from
 * anywhere, deleted once this pass is done. Renders the real dashboard shell
 * + the real Financial Reports components with representative fixture data
 * for every tab under Memberships / Expenses & Profit / Branches & Accounts,
 * so visual/UX mobile issues (not just hard overflow) can be inspected and
 * fixed without touching the live database or any real account.
 *
 * `/dev-mobile-audit` is outside `/dashboard`, so proxy.ts's auth matcher
 * doesn't gate it.
 */

import { useState } from "react";
import { DashboardSidebar } from "@/app/dashboard/dashboard-sidebar";
import { DashboardChrome } from "@/app/dashboard/dashboard-chrome";
import { NavigationPendingProvider } from "@/components/NavigationPending";
import { ReportTabs } from "@/features/financial-reports/components/ReportTabs";
import { ReportTable } from "@/features/financial-reports/components/ReportTable";
import { SummaryCard } from "@/features/reports/components/SummaryCard";
import { PeriodSelector } from "@/features/reports/components/PeriodSelector";
import type { ReportView } from "@/features/financial-reports/types";
import { REPORT_CATEGORIES, type ReportCategoryId } from "@/features/financial-reports/catalog";

const BRANCH = "Koramangala Extension";

function cmp(currentMinor: number, previousMinor: number) {
  const differenceMinor = currentMinor - previousMinor;
  return {
    currentMinor,
    previousMinor,
    differenceMinor,
    percentChange: previousMinor === 0 ? null : (differenceMinor / previousMinor) * 100,
    direction: (differenceMinor > 0 ? "up" : differenceMinor < 0 ? "down" : "flat") as
      | "up"
      | "down"
      | "flat",
  };
}

const VIEWS: Record<ReportCategoryId, ReportView[]> = {
  revenue: [],
  sales: [],
  memberships: [
    {
      id: "membership-revenue",
      name: "Membership Revenue",
      categoryId: "memberships",
      kpis: [
        { label: "Membership revenue", value: "₹12,45,678.00", comparison: cmp(1245678_00, 998000_00), comparisonLabel: "last month" },
        { label: "Membership payments", value: "184", hint: "Average ₹6,770.00 per payment." },
        { label: "New memberships", value: "22", hint: "₹1,86,340.00 collected." },
        { label: "Renewals", value: "162", hint: "₹10,59,338.00 collected." },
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
        rows: [
          { plan: "Annual Premium All-Access", payments: "64", collected: "₹4,32,000.00", share: "34.7%", avg: "₹6,750.00" },
          { plan: "Monthly Access", payments: "70", collected: "₹3,15,000.00", share: "25.3%", avg: "₹4,500.00" },
          { plan: "Student Special (mornings)", payments: "50", collected: "₹2,50,000.00", share: "20.1%", avg: "₹5,000.00" },
        ],
        emptyMessage: "No membership payments in this period.",
        footer: "3 plans · ₹12,45,678.00 total",
        pagination: { total: 3, page: 1, pageSize: 3, unit: "plans" },
      },
    },
    {
      id: "new-vs-renewals",
      name: "New vs Renewals",
      categoryId: "memberships",
      kpis: [
        { label: "New memberships", value: "22", hint: "₹1,86,340.00 collected from first-time members." },
        { label: "Renewals", value: "162", hint: "₹10,59,338.00 collected." },
        { label: "Renewal rate", value: "88.0%", hint: "162 of 184 memberships started." },
        { label: "New member value", value: "₹8,470.00", hint: "Average first payment." },
      ],
      table: {
        title: "New vs renewals this period",
        note: "Split by whether the membership that started was a member's first ever, or a later one.",
        searchPlaceholder: "Search…",
        columns: [
          { key: "kind", label: "" },
          { key: "count", label: "Memberships started", align: "right" },
          { key: "revenue", label: "Revenue", align: "right" },
        ],
        rows: [
          { kind: "New members", count: "22", revenue: "₹1,86,340.00" },
          { kind: "Renewals", count: "162", revenue: "₹10,59,338.00" },
        ],
        emptyMessage: "No memberships started in this period.",
        pagination: { total: 2, page: 1, pageSize: 2, unit: "rows" },
      },
    },
    {
      id: "plan-performance",
      name: "Plan Performance",
      categoryId: "memberships",
      kpis: [
        { label: "Best performing plan", value: "Annual Premium All-Access", hint: "₹4,32,000.00 from 64 payments this period." },
        { label: "Plans on sale", value: "5" },
        { label: "Plans in catalogue", value: "7" },
      ],
      table: {
        title: "Plan scorecard",
        note: "Revenue this period and active-member headcount per plan, org-wide.",
        searchPlaceholder: "Search plans…",
        columns: [
          { key: "plan", label: "Plan" },
          { key: "price", label: "Price", align: "right" },
          { key: "active", label: "Active members", align: "right" },
          { key: "revenue", label: "Revenue", align: "right" },
        ],
        rows: [
          { plan: "Annual Premium All-Access", price: "₹28,000.00", active: "64", revenue: "₹4,32,000.00" },
          { plan: "Monthly Access", price: "₹4,500.00", active: "70", revenue: "₹3,15,000.00" },
          { plan: "Student Special (mornings)", price: "₹5,000.00", active: "50", revenue: "₹2,50,000.00" },
        ],
        emptyMessage: "No plans in the catalogue yet.",
        footer: "7 plans",
        pagination: { total: 7, page: 1, pageSize: 7, unit: "plans" },
      },
    },
    {
      id: "expiring-churn",
      name: "Expiring & Churn",
      categoryId: "memberships",
      kpis: [
        { label: "Expiring in 7 days", value: "9", hint: "Live memberships ending within a week." },
        { label: "Lapsed in last 30 days", value: "4" },
        { label: "Lapsed, never since renewed", value: "18" },
        { label: "Lapse rate", value: "8.9%", hint: "Lapsed ÷ (active + lapsed) members." },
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
        rows: [
          { member: "Priyanka Subramaniam", plan: "Monthly Access", expires: "18 Sept 2026", days: "1" },
          { member: "Rahul Nair", plan: "Annual Premium All-Access", expires: "20 Sept 2026", days: "3" },
          { member: "Fatima Sheikh", plan: "Student Special (mornings)", expires: "23 Sept 2026", days: "6" },
        ],
        emptyMessage: "Nothing expiring in the next 7 days.",
        pagination: { total: 9, page: 1, pageSize: 25, unit: "memberships" },
      },
    },
  ],
  expenses: [
    {
      id: "expense-report",
      name: "Expense Report",
      categoryId: "expenses",
      banner: {
        title: "Expenses are entered manually.",
        body: "Only expenses recorded in the Expenses section are counted here. Anything paid outside MyFitDesk won't appear in profit figures.",
      },
      kpis: [
        { label: "Total expenses", value: "₹3,84,220.00", comparison: cmp(384220_00, 301000_00), comparisonLabel: "last month", hint: "18 entries recorded." },
        { label: "Largest expense", value: "₹1,20,000.00", hint: "Equipment Maintenance · 4 Sept 2026" },
        { label: "Recurring", value: "₹96,000.00", hint: "25.0% of expenses are recurring." },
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
        rows: [
          { date: "4 Sept 2026", description: "Annual AMC for treadmills", category: "Equipment Maintenance", paidBy: "Bank transfer", amount: "₹1,20,000.00" },
          { date: "2 Sept 2026", description: "Electricity bill", category: "Utilities", paidBy: "UPI", amount: "₹18,450.00" },
          { date: "1 Sept 2026", description: "Staff salaries", category: "Payroll", paidBy: "Bank transfer", amount: "₹2,45,770.00" },
        ],
        emptyMessage: "No expenses recorded in this period.",
        pagination: { total: 18, page: 1, pageSize: 25, unit: "entries" },
      },
    },
    {
      id: "expense-categories",
      name: "Expense Categories",
      categoryId: "expenses",
      kpis: [
        { label: "Biggest category", value: "Equipment Maintenance", hint: "₹1,20,000.00 · 31.2% of all expenses." },
        { label: "Categories used", value: "6" },
        { label: "Total expenses", value: "₹3,84,220.00" },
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
        rows: [
          { category: "Equipment Maintenance", entries: "1", amount: "₹1,20,000.00", share: "31.2%" },
          { category: "Payroll", entries: "3", amount: "₹2,45,770.00", share: "63.9%" },
        ],
        emptyMessage: "No expenses recorded in this period.",
        footer: "6 categories · ₹3,84,220.00 total",
        pagination: { total: 6, page: 1, pageSize: 6, unit: "categories" },
      },
    },
    {
      id: "profit-loss",
      name: "Profit & Loss",
      categoryId: "expenses",
      kpis: [
        { label: "Net profit", value: "₹8,61,458.00", hint: "Revenue ₹12,45,678.00 less expenses ₹3,84,220.00." },
        { label: "Gross profit", value: "₹9,50,000.00" },
        { label: "Revenue", value: "₹12,45,678.00", comparison: cmp(1245678_00, 998000_00), comparisonLabel: "last month" },
        { label: "Operating expenses", value: "₹3,84,220.00", comparison: cmp(384220_00, 301000_00), comparisonLabel: "last month" },
      ],
      table: {
        title: "Profit & loss statement",
        note: "This month · This branch.",
        searchPlaceholder: "Search lines…",
        columns: [
          { key: "line", label: "Line" },
          { key: "category", label: "Category" },
          { key: "amount", label: "This period", align: "right" },
        ],
        rows: [
          { line: "Membership & other revenue", category: "Income", amount: "₹12,45,678.00" },
          { line: "Equipment Maintenance", category: "Expense", amount: "−₹1,20,000.00" },
          { line: "Payroll", category: "Expense", amount: "−₹2,45,770.00" },
        ],
        emptyMessage: "Nothing recorded in this period.",
        footer: "Net profit ₹8,61,458.00",
        pagination: { total: 3, page: 1, pageSize: 3, unit: "lines" },
      },
    },
  ],
  accounts: [
    {
      id: "branch-comparison",
      name: "Branch Comparison",
      categoryId: "accounts",
      kpis: [
        { label: "Top branch", value: "Koramangala Extension", hint: "₹8,40,000.00 collected · 52.3% of group revenue." },
        { label: "Branches", value: "3" },
        { label: "Group revenue", value: "₹16,05,678.00" },
        { label: "Group profit", value: "₹9,10,000.00", hint: "56.7% net margin." },
      ],
      table: {
        title: "Branch scorecard",
        note: "Switch the branch filter above to drill into one.",
        searchPlaceholder: "Search branches…",
        columns: [
          { key: "branch", label: "Branch" },
          { key: "members", label: "Active members", align: "right" },
          { key: "revenue", label: "Revenue", align: "right" },
          { key: "expenses", label: "Expenses", align: "right" },
          { key: "profit", label: "Net profit", align: "right" },
        ],
        rows: [
          { branch: "Koramangala Extension", members: "212", revenue: "₹8,40,000.00", expenses: "₹1,90,000.00", profit: "₹6,50,000.00" },
          { branch: "Main Branch", members: "184", revenue: "₹5,65,678.00", expenses: "₹1,50,000.00", profit: "₹4,15,678.00" },
          { branch: "Fitness Centre — Whitefield", members: "96", revenue: "₹2,00,000.00", expenses: "₹80,000.00", profit: "₹1,20,000.00" },
        ],
        emptyMessage: "No branches to compare yet.",
        footer: "3 branches · ₹16,05,678.00 group revenue",
        pagination: { total: 3, page: 1, pageSize: 3, unit: "branches" },
      },
    },
    {
      id: "transaction-ledger",
      name: "Transaction Ledger",
      categoryId: "accounts",
      kpis: [
        { label: "Entries this period", value: "212", hint: "184 in, 28 out on this page." },
        { label: "Money in", value: "₹12,45,678.00", hint: "Payments collected, before refunds." },
        { label: "Money out", value: "₹3,90,220.00", hint: "Recorded expenses plus refunds paid back." },
        { label: "Net", value: "₹8,55,458.00" },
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
        rows: [
          { date: "4 Sept 2026", entry: "Payment from Priyanka Subramaniam", direction: "In", amount: "₹6,750.00" },
          { date: "4 Sept 2026", entry: "Refund to Rahul Nair", direction: "Out", amount: "−₹2,500.00" },
          { date: "3 Sept 2026", entry: "Equipment Maintenance", direction: "Out", amount: "−₹1,20,000.00" },
        ],
        emptyMessage: "No recorded money movement in this period.",
        pagination: { total: 212, page: 1, pageSize: 25, unit: "entries" },
      },
    },
    {
      id: "account-summary",
      name: "Account Summary",
      categoryId: "accounts",
      banner: {
        title: "MyFitDesk doesn't track bank, UPI or cash account balances.",
        body: "Nothing here is an account balance — it's real money in (by how it was collected) against real money out (recorded expenses and refunds). Connect a payment gateway in Settings to see gateway settlement details for individual payments.",
      },
      kpis: [
        { label: "Money in", value: "₹12,45,678.00", hint: "Payments collected this period, before refunds." },
        { label: "Money out", value: "₹3,90,220.00", hint: "Recorded expenses plus refunds paid back." },
        { label: "Net", value: "₹8,55,458.00" },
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
        rows: [
          { method: "UPI", payments: "120", collected: "₹8,10,000.00", share: "65.0%" },
          { method: "Cash", payments: "40", collected: "₹2,50,000.00", share: "20.1%" },
          { method: "Bank transfer", payments: "24", collected: "₹1,85,678.00", share: "14.9%" },
        ],
        emptyMessage: "No successful payments in this period.",
        pagination: { total: 3, page: 1, pageSize: 3, unit: "methods" },
      },
    },
  ],
};

const CATS: ReportCategoryId[] = ["memberships", "expenses", "accounts"];

export default function DevMobileAudit() {
  const [catId, setCatId] = useState<ReportCategoryId>("memberships");
  const [reportIdx, setReportIdx] = useState(0);
  const category = REPORT_CATEGORIES.find((c) => c.id === catId)!;
  const views = VIEWS[catId];
  const view = views[reportIdx] ?? views[0];

  return (
    <NavigationPendingProvider>
      <div className="flex h-dvh flex-col overflow-hidden md:flex-row">
        <DashboardSidebar
          organizationName="The Oxygen Gym & Fitness Centre"
          email="owner@fitdesk.demo"
          firstName="Imran"
          lastName="Khan"
          role="owner"
          unreadNotifications={3}
        />
        <div className="flex h-dvh flex-1 flex-col md:min-w-0 md:ml-60">
          <header className="flex flex-shrink-0 items-center gap-3 border-b-[1.5px] border-ink bg-paper px-4 py-3 md:px-6">
            <DashboardChrome
              organizationName="The Oxygen Gym & Fitness Centre"
              email="owner@fitdesk.demo"
              firstName="Imran"
              lastName="Khan"
              role="owner"
              unreadNotifications={3}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[9.5px] font-bold uppercase tracking-[0.13em] text-mute">
                The Oxygen Gym & Fitness Centre
              </span>
              <span className="truncate text-[13px] font-bold tracking-[-0.01em]">{BRANCH}</span>
            </span>
          </header>

          <main className="flex-1 overflow-y-auto bg-paper pb-20 md:pb-8">
            <div className="mx-auto w-full md:max-w-4xl">
              <div className="flex flex-wrap gap-2 border-b border-line bg-sand/40 p-3">
                {CATS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setCatId(id);
                      setReportIdx(0);
                    }}
                    className={`min-h-[34px] border-[1.5px] px-2.5 text-[11px] font-bold ${
                      catId === id ? "border-ink bg-ink text-paper" : "border-line text-mute"
                    }`}
                  >
                    {REPORT_CATEGORIES.find((c) => c.id === id)!.name}
                  </button>
                ))}
              </div>

              <div className="mt-8 w-full">
                {category.reports.length > 1 ? (
                  <ReportTabs
                    tabs={category.reports.map((r, i) => ({
                      id: r.id,
                      name: r.name,
                      href: `/dev-mobile-audit?report=${r.id}`,
                      active: i === reportIdx,
                    }))}
                  />
                ) : null}
              </div>

              {/* real tab click, since ReportTabs uses PendingLink (real <a>) which we can't
                  intercept here without a router — expose plain buttons instead */}
              <div className="flex flex-wrap gap-1.5 bg-sand/20 p-2">
                {views.map((v, i) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setReportIdx(i)}
                    className={`min-h-[30px] border px-2 text-[10px] font-bold ${
                      i === reportIdx ? "border-ink bg-ink text-paper" : "border-line text-mute"
                    }`}
                  >
                    {v.name}
                  </button>
                ))}
              </div>

              <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
                <div key={view.id} className="flex flex-col gap-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
                        Financial Reports · {category.name}
                      </span>
                      <h1 className="font-display text-2xl tracking-[-0.025em]">{view.name}</h1>
                      <p className="text-[11.5px] text-mute">This month · This branch</p>
                    </div>
                    <a
                      href="#"
                      className="flex min-h-[38px] flex-shrink-0 items-center justify-center gap-2 border-[1.5px] border-line px-3 text-[11px] font-bold text-mute"
                    >
                      Export CSV
                    </a>
                  </div>

                  <PeriodSelector
                    periodKind="month"
                    startDate="2026-09-01"
                    endDate="2026-09-30"
                    todayIso="2026-09-17"
                    branches={[
                      { id: "1", name: BRANCH },
                      { id: "2", name: "Main Branch" },
                      { id: "3", name: "Fitness Centre — Whitefield" },
                    ]}
                    scope="branch"
                    currentBranchId="1"
                  />

                  {view.banner ? (
                    <div className="flex gap-3.5 bg-ink px-4 py-3.5 text-paper">
                      <span className="mt-1.5 h-2 w-2 flex-shrink-0 bg-hi" aria-hidden />
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-paper">{view.banner.title}</p>
                        <p className="mt-1 text-[12px] leading-relaxed text-paper/75">{view.banner.body}</p>
                      </div>
                    </div>
                  ) : null}

                  <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {view.kpis.map((kpi, i) => (
                      <SummaryCard key={kpi.label} {...kpi} hero={i === 0} />
                    ))}
                  </section>

                  <ReportTable key={view.id} data={view.table} />
                </div>
              </div>
            </div>
          </main>
        </div>
      </div>
    </NavigationPendingProvider>
  );
}
