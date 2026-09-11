import type { DateRange, Granularity, PeriodKind, ResolvedPeriod } from "./period";

/**
 * The shape of a financial report, computed once on the server and handed
 * to the page, the charts, the CSV route and the PDF builder alike.
 *
 * Deliberately free of database identifiers except where a UI control needs
 * one (`branches[].id`, used only as a React key and a filter value) — the
 * CSV and PDF are built from this same object, and requirement 7 forbids
 * internal ids leaking into an exported report. Member ids, payment ids and
 * subscription ids never leave queries.ts.
 */

export type Direction = "up" | "down" | "flat";

export type Comparison = {
  currentMinor: number;
  previousMinor: number;
  /** current − previous, in minor units. */
  differenceMinor: number;
  /**
   * Percentage change, or `null` when the previous period is zero. There is
   * no meaningful percentage increase from nothing, and reporting one
   * (0 → ₹5,000 as "+100%", or worse, Infinity) is exactly the misleading
   * conclusion requirement 5 rules out. Callers render "no comparable
   * revenue" instead.
   */
  percentChange: number | null;
  direction: Direction;
};

export type CountComparison = {
  current: number;
  previous: number;
  difference: number;
  percentChange: number | null;
  direction: Direction;
};

export type TrendPoint = {
  /** Bucket start date, ISO, in the gym's timezone. */
  key: string;
  /** Short axis label ("3 Sep", "1–7 Sep", "Sep 2026"). */
  label: string;
  /** Full label for tooltips and screen readers. */
  fullLabel: string;
  revenueMinor: number;
  transactions: number;
  membershipMinor: number;
  otherMinor: number;
  /** Same-index bucket of the previous period, when one exists. */
  previousRevenueMinor: number | null;
  previousLabel: string | null;
};

export type BreakdownSlice = {
  key: string;
  label: string;
  amountMinor: number;
  count: number;
  /** 0–1 share of the total this breakdown sums to. */
  share: number;
};

export type StatusSlice = BreakdownSlice & {
  /** Whether this status counts toward recorded revenue. */
  countsAsRevenue: boolean;
  description: string;
};

export type BranchSlice = BreakdownSlice & { id: string };

export type MembershipMetrics = {
  revenueMinor: number;
  transactions: number;
  averageMinor: number;
  /** Split of membership revenue by whether the term paid for was the
   * member's first ever, or a later one. */
  newRevenueMinor: number;
  renewalRevenueMinor: number;
  newTransactions: number;
  renewalTransactions: number;
  /** Memberships that *started* inside the period, however they were paid
   * for — a different question from the revenue split above. */
  startedNew: number;
  startedRenewal: number;
  comparison: Comparison;
};

export type Insight = {
  id: string;
  tone: "positive" | "negative" | "neutral";
  text: string;
};

/** Product/supplement sales in the period — from inventory_sales
 * (migration 0058), entirely separate from membership payments. Null when
 * the gym has no inventory sales at all in its history (mirrors
 * `membership`'s own null-when-nothing-to-show convention), not merely none
 * in this period, so the card can say "no product sales recorded" instead
 * of an empty ₹0 row for a gym that has never used the Inventory module. */
export type ProductMetrics = {
  /** Sum of inventory_sales.base_amount_minor — net of GST, the actual
   * product revenue, matching how membership revenue is reported net of
   * the plan's own GST (see revenue.gstCollectedMinor below). */
  revenueMinor: number;
  /** Sum of inventory_sales.total_cost_minor — the moving-average-cost
   * basis snapshotted at the moment of each sale (see the Inventory
   * module's migration comment for why this is never recomputed later). */
  cogsMinor: number;
  grossProfitMinor: number;
  unitsSold: number;
  transactions: number;
  averageMinor: number;
  comparison: Comparison;
};

/** Operating expenses in the period — from `expenses` (migration 0058).
 * Amounts are net of GST (amount_minor, not total_amount_minor) for the
 * same "tax is not an operating cost" reason product/membership revenue
 * excludes it. Rows categorised "Inventory Purchase" are counted here by
 * category label but flagged separately so profitability can exclude them
 * — a real inventory purchase's cost already reaches profit through COGS
 * when it's sold; counting a same-named expense entry too would be the
 * exact double-count Phase 7's own rule forbids. */
export type ExpenseMetrics = {
  totalMinor: number;
  /** totalMinor minus whatever was categorised "Inventory Purchase" — this
   * is the figure profitability.operatingExpensesMinor actually uses. */
  operatingMinor: number;
  inventoryPurchaseCategoryMinor: number;
  transactions: number;
  byCategory: BreakdownSlice[];
  comparison: Comparison;
};

/** GST collected (memberships + product sales) vs. paid (on inventory
 * purchases) in the period — kept separate from revenue/expenses per
 * Phase 4's own rule: "GST collected should NOT simply be treated as
 * revenue for profit calculations." */
export type GstSummary = {
  collectedOnMembershipsMinor: number;
  collectedOnProductsMinor: number;
  collectedMinor: number;
  paidOnPurchasesMinor: number;
  netMinor: number;
};

/** A point-in-time snapshot, not period-bound — "how much stock is sitting
 * on the shelf right now", which doesn't belong to any date range. Null
 * when the gym has never added an inventory product. */
export type InventorySnapshot = {
  totalProducts: number;
  totalQuantity: number;
  valueMinor: number;
  lowStockCount: number;
  expiringCount: number;
};

/** Revenue minus COGS minus operating expenses — computed once, here,
 * rather than re-derived by the page/PDF/CSV each in their own way (the
 * exact drift this app has been burned by before with duplicated
 * calculations). Every input is already net of GST. */
export type Profitability = {
  grossProfitMinor: number;
  operatingExpensesMinor: number;
  netProfitMinor: number;
};

export type ReportScope = {
  /** Branch ids actually aggregated. */
  branchIds: string[];
  label: string;
  isAllBranches: boolean;
};

export type FinancialReport = {
  generatedAt: string;
  timeZone: string;
  currency: string;
  gymName: string;
  period: {
    kind: PeriodKind;
    label: string;
    granularity: Granularity;
    startDate: string;
    endDate: string;
    previous: DateRange & { label: string };
  };
  scope: ReportScope;
  revenue: {
    /** Gross collected in the period — every payment taken in it, including
     * ones refunded later. Deliberately stable: re-running a closed month's
     * report must give the same figure it gave when the month closed. */
    totalMinor: number;
    /** Refunds that HAPPENED in this period, whenever the original payment
     * was taken. Attributing them to the original month instead is what made
     * a closed month's revenue silently shrink (audit finding H-3). */
    refundedMinor: number;
    /** `totalMinor - refundedMinor`. */
    netMinor: number;
    refunds: number;
    transactions: number;
    averageMinor: number;
    comparison: Comparison;
    transactionsComparison: CountComparison;
    averageComparison: Comparison;
    /** Sum of payments.gst_amount_minor for the same rows totalMinor sums —
     * already included in totalMinor (GST is part of what was collected),
     * broken out here so tax stays separately identifiable, per Phase 4's
     * "do not store only the final amount" rule extended to reporting. */
    gstCollectedMinor: number;
  };
  membership: MembershipMetrics | null;
  other: { revenueMinor: number; transactions: number };
  outstanding: { pendingMinor: number; pendingCount: number };
  /** Product/supplement sales — see ProductMetrics's own doc comment for
   * why this is null rather than a zeroed object. */
  product: ProductMetrics | null;
  expenses: ExpenseMetrics;
  gst: GstSummary;
  /** Current stock snapshot — not period-bound, see InventorySnapshot. */
  inventory: InventorySnapshot | null;
  profitability: Profitability;
  trend: TrendPoint[];
  sources: BreakdownSlice[];
  plans: BreakdownSlice[];
  methods: BreakdownSlice[];
  statuses: StatusSlice[];
  branches: BranchSlice[];
  insights: Insight[];
  /** False when the period recorded no payments at all — the page shows an
   * explanatory empty state rather than a wall of ₹0 cards. */
  hasData: boolean;
  /** True when the gym has never recorded a payment at all, in any period —
   * a different message from "nothing in this period". */
  hasAnyHistory: boolean;
};

export type { ResolvedPeriod };
