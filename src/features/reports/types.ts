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
  };
  membership: MembershipMetrics | null;
  other: { revenueMinor: number; transactions: number };
  outstanding: { pendingMinor: number; pendingCount: number };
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
