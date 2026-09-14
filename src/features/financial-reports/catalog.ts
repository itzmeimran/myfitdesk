/**
 * The Financial Reports category → report registry.
 *
 * Plain data, deliberately not a "use client" module — `nav-items.ts` (a
 * Server-Component-safe data file) reads this to build the sidebar's
 * "Financial Reports" group, the same reason that file itself carries no
 * directive. Report ids are URL slugs (`?report=…`), never display names, so
 * a renamed report doesn't break a bookmarked link.
 *
 * This is the equivalent of the imported design's `CATS` registry, restructured
 * around real data sources rather than hardcoded numbers — see
 * `src/features/financial-reports/service.ts` for what each id actually
 * computes.
 */

export type ReportCategoryId = "revenue" | "memberships" | "sales" | "expenses" | "accounts";

export type ReportId =
  | "revenue-report"
  | "payment-collections"
  | "payment-methods"
  | "outstanding-dues"
  | "refunds-adjustments"
  | "membership-revenue"
  | "new-vs-renewals"
  | "plan-performance"
  | "expiring-churn"
  | "product-sales"
  | "inventory-valuation"
  | "stock-movement"
  | "expense-report"
  | "expense-categories"
  | "profit-loss"
  | "branch-comparison"
  | "transaction-ledger"
  | "account-summary";

export type ReportCategory = {
  id: ReportCategoryId;
  name: string;
  reports: { id: ReportId; name: string }[];
};

export const REPORT_CATEGORIES: ReportCategory[] = [
  {
    id: "revenue",
    name: "Revenue & Payments",
    reports: [
      { id: "revenue-report", name: "Revenue Report" },
      { id: "payment-collections", name: "Payment Collections" },
      { id: "payment-methods", name: "Payment Methods" },
      { id: "outstanding-dues", name: "Outstanding Dues" },
      { id: "refunds-adjustments", name: "Refunds & Adjustments" },
    ],
  },
  {
    id: "memberships",
    name: "Memberships",
    reports: [
      { id: "membership-revenue", name: "Membership Revenue" },
      { id: "new-vs-renewals", name: "New vs Renewals" },
      { id: "plan-performance", name: "Plan Performance" },
      { id: "expiring-churn", name: "Expiring & Churn" },
    ],
  },
  {
    id: "sales",
    name: "Sales & Inventory",
    reports: [
      { id: "product-sales", name: "Product Sales" },
      { id: "inventory-valuation", name: "Inventory Valuation" },
      { id: "stock-movement", name: "Stock Movement" },
    ],
  },
  {
    id: "expenses",
    name: "Expenses & Profit",
    reports: [
      { id: "expense-report", name: "Expense Report" },
      { id: "expense-categories", name: "Expense Categories" },
      { id: "profit-loss", name: "Profit & Loss" },
    ],
  },
  {
    id: "accounts",
    name: "Branches & Accounts",
    reports: [
      { id: "branch-comparison", name: "Branch Comparison" },
      { id: "transaction-ledger", name: "Transaction Ledger" },
      { id: "account-summary", name: "Account Summary" },
    ],
  },
];

export const REPORT_COUNT = REPORT_CATEGORIES.reduce((sum, c) => sum + c.reports.length, 0);

export function findCategory(id: string | null | undefined): ReportCategory {
  return REPORT_CATEGORIES.find((c) => c.id === id) ?? REPORT_CATEGORIES[0];
}

export function findReportName(id: ReportId): string {
  for (const category of REPORT_CATEGORIES) {
    const report = category.reports.find((r) => r.id === id);
    if (report) return report.name;
  }
  return id;
}

/** The category a report id belongs to. Falls back to the first category for
 * an id that somehow isn't in the registry — same "degrade to a sensible
 * default" rule as `resolveReport`. */
export function categoryForReport(id: ReportId): ReportCategory {
  return REPORT_CATEGORIES.find((c) => c.reports.some((r) => r.id === id)) ?? REPORT_CATEGORIES[0];
}

/** Resolves a possibly-invalid `?report=` value against the active category,
 * falling back to that category's first report — a hand-edited or stale URL
 * degrades to a sensible default instead of a blank page. */
export function resolveReport(
  category: ReportCategory,
  reportId: string | null | undefined,
): { id: ReportId; name: string } {
  return category.reports.find((r) => r.id === reportId) ?? category.reports[0];
}

/**
 * What a category's sidebar badge actually counts, in plain words — the
 * exact table-per-category mapping migration `0061`'s own comment documents
 * (`report_category_badges`), restated here so the badge can be explained on
 * screen instead of just cleared. Kept next to `REPORT_CATEGORIES` so the two
 * can't drift the way `catalog.ts` and the migration's own comment already
 * warn each other not to.
 */
export function categoryActivityLabel(category: ReportCategoryId, count: number): string {
  const s = count === 1 ? "" : "s";
  switch (category) {
    case "revenue":
      return `payment${s}`;
    case "memberships":
      return `membership change${s} — new sales, renewals or plan changes`;
    case "sales":
      return `product sale${s}`;
    case "expenses":
      return `expense${s}`;
    case "accounts":
      return `payment${s} or expense${s}`;
  }
}
