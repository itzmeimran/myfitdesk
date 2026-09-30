import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { addDaysIso } from "@/core/membership/status";
import { startOfZonedDayUtcIso, zonedDayIso } from "@/core/dates/timezone";
import { isMissingTableError } from "@/core/db/missing-table";
import { methodLabel } from "@/features/payments/method-label";
import {
  bucketKeyFor,
  bucketKeysFor,
  bucketLabel,
  bucketFullLabel,
  type DateRange,
  type ResolvedPeriod,
  type WeekStart,
} from "./period";
import { buildInsights } from "./insights";
import type {
  BranchSlice,
  BreakdownSlice,
  Comparison,
  CountComparison,
  ExpenseMetrics,
  FinancialReport,
  GstSummary,
  InventorySnapshot,
  MembershipMetrics,
  Profitability,
  ProductMetrics,
  ReportScope,
  StatusSlice,
  TrendPoint,
} from "./types";

/**
 * Server-side aggregation for the Financial Reports dashboard.
 *
 * One paginated scan covers the selected period *and* its comparison
 * period (they are disjoint but adjacent in time, so a single
 * `paid_at >= previousStart AND paid_at < selectedEnd` range fetches both),
 * and every metric on the page is folded out of those rows in memory. The
 * alternative — a query per card — would be a dozen round trips for the
 * same bytes.
 *
 * Isolation: every query is `.eq("organization_id", …)` and
 * `.in("branch_id", …)` with branch ids that came from the caller's own
 * `SessionContext.branches`, which RLS already filtered to what they may
 * see. RLS is the real boundary (payments_select, migration 0025 — staff
 * read only their own rows, trainers read none); these filters are the
 * second lock. The page is owner-only on top of that.
 *
 * Money: `amount_minor` is an integer throughout — every sum, average and
 * percentage here works in minor units and only the presentation layer
 * divides. No float ever touches a currency amount.
 */

const PAGE = 1000;
const ID_CHUNK = 150;

type PaymentSlim = {
  amount_minor: number;
  currency: string;
  method: Database["public"]["Tables"]["payments"]["Row"]["method"];
  status: Database["public"]["Tables"]["payments"]["Row"]["status"];
  paid_at: string;
  /** When the refund happened — null unless status is `refunded`. Reports
   * attribute a refund to this instant, not to `paid_at`. */
  refunded_at: string | null;
  subscription_id: string | null;
  member_id: string;
  branch_id: string;
  /** migration 0058 — 0/null on every payment that isn't against a
   * GST-enabled plan. Already included in amount_minor; broken out for
   * revenue.gstCollectedMinor. */
  gst_amount_minor: number | null;
};

const PAYMENT_COLUMNS =
  "amount_minor, currency, method, status, paid_at, refunded_at, subscription_id, member_id, branch_id, gst_amount_minor";

async function fetchPaymentsInRange(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchIds: string[],
  fromInstant: string,
  toInstantExclusive: string,
): Promise<PaymentSlim[]> {
  const rows: PaymentSlim[] = [];

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("payments")
      .select(PAYMENT_COLUMNS)
      .eq("organization_id", organizationId)
      .in("branch_id", branchIds)
      .gte("paid_at", fromInstant)
      .lt("paid_at", toInstantExclusive)
      .order("paid_at", { ascending: true })
      .range(from, from + PAGE - 1);

    if (error) throw new Error(`Failed to load payments for the report: ${error.message}`);
    const page = (data ?? []) as PaymentSlim[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }

  return rows;
}

/** `.in()` has a practical URL-length ceiling, so id lookups go in chunks. */
export function chunk<T>(items: T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Inclusive calendar range → the half-open UTC instant range a
 * `timestamptz` column is compared against. The end is the *start of the
 * day after* `endDate`, so a payment taken at 23:59 local on the last day
 * is inside the period and one taken at 00:00 the next day is not. */
export function periodInstantRange(
  range: DateRange,
  timeZone: string,
): { fromInstant: string; toInstantExclusive: string } {
  return {
    fromInstant: startOfZonedDayUtcIso(range.startDate, timeZone),
    toInstantExclusive: startOfZonedDayUtcIso(addDaysIso(range.endDate, 1), timeZone),
  };
}

function inRange(paidAt: string, from: string, toExclusive: string): boolean {
  return paidAt >= from && paidAt < toExclusive;
}

// A bounded cap, not full pagination like fetchPaymentsInRange — inventory
// sales/purchases/expenses at this app's scale don't approach payments'
// volume, and this only ever covers one report period at a time. Revisit
// with real pagination if a gym's actual data ever gets close to this.
const EXTRAS_CAP = 5000;

type InventorySaleSlim = {
  base_amount_minor: number;
  total_cost_minor: number;
  gst_amount_minor: number;
  quantity: number;
};

/** inventory_sales.sale_date is a plain `date`, not a `timestamptz` — no
 * timezone conversion needed, unlike payments.paid_at. */
async function fetchInventorySalesInRange(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchIds: string[],
  fromIso: string,
  toIso: string,
): Promise<InventorySaleSlim[]> {
  const { data, error } = await supabase
    .from("inventory_sales")
    .select("base_amount_minor, total_cost_minor, gst_amount_minor, quantity")
    .eq("organization_id", organizationId)
    .in("branch_id", branchIds)
    .gte("sale_date", fromIso)
    .lte("sale_date", toIso)
    .limit(EXTRAS_CAP);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load product sales for the report: ${error.message}`);
  }
  return data ?? [];
}

type InventoryPurchaseSlim = { gst_amount_minor: number; total_cost_minor: number };

async function fetchInventoryPurchasesInRange(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchIds: string[],
  fromIso: string,
  toIso: string,
): Promise<InventoryPurchaseSlim[]> {
  const { data, error } = await supabase
    .from("inventory_purchases")
    .select("gst_amount_minor, total_cost_minor")
    .eq("organization_id", organizationId)
    .in("branch_id", branchIds)
    // purchase_date is optional (Phase 2's own rule) — a purchase logged
    // with no date can't be placed in any period, so it's excluded here
    // rather than silently attributed to one.
    .not("purchase_date", "is", null)
    .gte("purchase_date", fromIso)
    .lte("purchase_date", toIso)
    .limit(EXTRAS_CAP);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load inventory purchases for the report: ${error.message}`);
  }
  return data ?? [];
}

type ExpenseSlim = { category: string; amount_minor: number; total_amount_minor: number };

async function fetchExpensesInRange(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchIds: string[],
  fromIso: string,
  toIso: string,
): Promise<ExpenseSlim[]> {
  const { data, error } = await supabase
    .from("expenses")
    .select("category, amount_minor, total_amount_minor")
    .eq("organization_id", organizationId)
    .in("branch_id", branchIds)
    .gte("expense_date", fromIso)
    .lte("expense_date", toIso)
    .limit(EXTRAS_CAP);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load expenses for the report: ${error.message}`);
  }
  return data ?? [];
}

/** Current stock snapshot — deliberately not period-bound (see
 * InventorySnapshot's own doc comment). */
async function fetchInventorySnapshot(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchIds: string[],
): Promise<InventorySnapshot | null> {
  const { data, error } = await supabase
    .from("inventory_products")
    .select("current_stock, average_cost_minor, low_stock_threshold, expiry_date, status")
    .eq("organization_id", organizationId)
    .in("branch_id", branchIds)
    .is("deleted_at", null)
    .limit(EXTRAS_CAP);

  if (error) {
    if (isMissingTableError(error)) return null;
    throw new Error(`Failed to load the inventory snapshot: ${error.message}`);
  }
  if (!data || data.length === 0) return null;

  const active = data.filter((p) => p.status === "active");
  const todayIso = new Date().toISOString().slice(0, 10);
  const horizonIso = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  return {
    totalProducts: active.length,
    totalQuantity: active.reduce((sum, p) => sum + p.current_stock, 0),
    valueMinor: active.reduce((sum, p) => sum + p.current_stock * p.average_cost_minor, 0),
    lowStockCount: active.filter((p) => p.current_stock <= p.low_stock_threshold).length,
    expiringCount: active.filter(
      (p) => p.expiry_date !== null && p.expiry_date <= horizonIso && p.expiry_date >= todayIso,
    ).length,
  };
}

export function compare(currentMinor: number, previousMinor: number): Comparison {
  const differenceMinor = currentMinor - previousMinor;
  return {
    currentMinor,
    previousMinor,
    differenceMinor,
    // Guarding on `previousMinor === 0` is what keeps a division by zero —
    // and the meaningless "+∞%" it produces — off a financial dashboard.
    percentChange: previousMinor === 0 ? null : (differenceMinor / previousMinor) * 100,
    direction: differenceMinor > 0 ? "up" : differenceMinor < 0 ? "down" : "flat",
  };
}

export function compareCounts(current: number, previous: number): CountComparison {
  const difference = current - previous;
  return {
    current,
    previous,
    difference,
    percentChange: previous === 0 ? null : (difference / previous) * 100,
    direction: difference > 0 ? "up" : difference < 0 ? "down" : "flat",
  };
}

export function sumMinor(rows: { amount_minor: number }[]): number {
  return rows.reduce((total, r) => total + r.amount_minor, 0);
}

/** Integer-safe mean in minor units — rounds to the nearest paisa rather
 * than carrying a float through to the display layer. */
export function averageMinor(totalMinor: number, count: number): number {
  return count === 0 ? 0 : Math.round(totalMinor / count);
}

export function toSlices(
  entries: { key: string; label: string; amountMinor: number; count: number }[],
): BreakdownSlice[] {
  const total = entries.reduce((sum, e) => sum + e.amountMinor, 0);
  return entries
    .filter((e) => e.count > 0)
    .map((e) => ({ ...e, share: total === 0 ? 0 : e.amountMinor / total }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
}

const STATUS_META: Record<
  PaymentSlim["status"],
  { label: string; countsAsRevenue: boolean; description: string }
> = {
  succeeded: {
    label: "Succeeded",
    countsAsRevenue: true,
    description: "Collected and confirmed",
  },
  pending_confirmation: {
    label: "Pending",
    countsAsRevenue: false,
    description: "Recorded, awaiting owner confirmation",
  },
  refunded: {
    label: "Refunded",
    countsAsRevenue: false,
    description: "Returned to the member",
  },
  cancelled: {
    label: "Rejected",
    countsAsRevenue: false,
    description: "Rejected before it was confirmed",
  },
  voided: {
    label: "Voided",
    countsAsRevenue: false,
    description: "Retained for audit; excluded from revenue",
  },
};

export type FinancialReportInput = {
  organizationId: string;
  gymName: string;
  currency: string;
  timeZone: string;
  weekStart: WeekStart;
  period: ResolvedPeriod;
  /** Branches to aggregate — already narrowed to what this user may see. */
  branches: { id: string; name: string }[];
  scopeLabel: string;
  isAllBranches: boolean;
};

export async function getFinancialReport(
  supabase: SupabaseClient<Database>,
  input: FinancialReportInput,
): Promise<FinancialReport> {
  const { organizationId, period, timeZone, weekStart } = input;
  const branchIds = input.branches.map((b) => b.id);
  const branchNames = new Map(input.branches.map((b) => [b.id, b.name]));

  const scope: ReportScope = {
    branchIds,
    label: input.scopeLabel,
    isAllBranches: input.isAllBranches,
  };

  if (branchIds.length === 0) {
    return emptyReport(input, scope, false);
  }

  const current = periodInstantRange(period, timeZone);
  const previous = periodInstantRange(period.previous, timeZone);

  // One scan covering both windows. `previous.fromInstant` is always the
  // earlier of the two starts (the comparison period ends the day before
  // the selected one begins), so this range is a superset of both.
  const [rows, anyHistory] = await Promise.all([
    fetchPaymentsInRange(
      supabase,
      organizationId,
      branchIds,
      previous.fromInstant,
      current.toInstantExclusive,
    ),
    supabase
      .from("payments")
      .select("branch_id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .in("branch_id", branchIds),
  ]);

  if (anyHistory.error) {
    throw new Error(`Failed to load payment history: ${anyHistory.error.message}`);
  }

  const currentRows = rows.filter((r) =>
    inRange(r.paid_at, current.fromInstant, current.toInstantExclusive),
  );
  const previousRows = rows.filter((r) =>
    inRange(r.paid_at, previous.fromInstant, previous.toInstantExclusive),
  );

  // "Collected in this period" includes payments later refunded: the money
  // WAS taken then, and a closed month's figure must not change afterwards.
  // Filtering on `status === "succeeded"` alone removed a refunded payment
  // from its original month and recorded it in no other, so the same month's
  // report gave different answers before and after a refund (audit finding
  // H-3 — verified on real data: Demo Gym's June read ₹30,952, then ₹28,152
  // once a 4 July refund landed, with nothing in July to explain it).
  const isCollected = (r: PaymentSlim) => r.status === "succeeded" || r.status === "refunded";
  const succeeded = currentRows.filter(isCollected);
  const previousSucceeded = previousRows.filter(isCollected);
  const pending = currentRows.filter((r) => r.status === "pending_confirmation");

  // Refunds belong to the period they HAPPENED in, which is often not the
  // period that collected the original payment — so they are matched on
  // `refunded_at` against the full scanned set, not against currentRows
  // (whose membership is decided by `paid_at`). A refunded row with no
  // `refunded_at` predates migration 0023; it falls back to `paid_at` so it
  // still lands somewhere rather than being silently dropped.
  const refundInstant = (r: PaymentSlim) => r.refunded_at ?? r.paid_at;
  const isRefundIn = (r: PaymentSlim, range: { fromInstant: string; toInstantExclusive: string }) =>
    r.status === "refunded" && inRange(refundInstant(r), range.fromInstant, range.toInstantExclusive);
  const refundsThisPeriod = rows.filter((r) => isRefundIn(r, current));
  const refundsPreviousPeriod = rows.filter((r) => isRefundIn(r, previous));

  const totalMinor = sumMinor(succeeded);
  const refundedMinor = sumMinor(refundsThisPeriod);
  const previousTotalMinor = sumMinor(previousSucceeded);
  const previousRefundedMinor = sumMinor(refundsPreviousPeriod);
  const avg = averageMinor(totalMinor, succeeded.length);
  const previousAvg = averageMinor(previousTotalMinor, previousSucceeded.length);

  // ---- membership vs other -------------------------------------------
  const membershipPayments = succeeded.filter((r) => r.subscription_id !== null);
  const otherPayments = succeeded.filter((r) => r.subscription_id === null);
  const previousMembership = previousSucceeded.filter((r) => r.subscription_id !== null);

  const subscriptionIds = [
    ...new Set(membershipPayments.map((r) => r.subscription_id as string)),
  ];
  const subscriptions = await fetchSubscriptionsByIds(supabase, organizationId, subscriptionIds);
  const startedTerms = await fetchTermsStartedInPeriod(
    supabase,
    organizationId,
    branchIds,
    period,
  );

  // "New" means the term paid for was this member's first ever; anything
  // later is a renewal. That needs each member's full term history, not
  // just the terms inside the period — a term bought this month is only a
  // renewal because an earlier one exists outside the window.
  const memberIds = [
    ...new Set([
      ...subscriptions.map((s) => s.member_id),
      ...startedTerms.map((s) => s.member_id),
    ]),
  ];
  const firstTermIdByMember = await fetchFirstTermPerMember(supabase, organizationId, memberIds);

  const isFirstTerm = (subscriptionId: string, memberId: string) =>
    firstTermIdByMember.get(memberId) === subscriptionId;

  const subscriptionById = new Map(subscriptions.map((s) => [s.id, s]));

  let newRevenueMinor = 0;
  let renewalRevenueMinor = 0;
  let newTransactions = 0;
  let renewalTransactions = 0;
  for (const p of membershipPayments) {
    const sub = subscriptionById.get(p.subscription_id as string);
    // A payment whose term we could not read (deleted, or outside RLS)
    // still counts toward membership revenue — it just cannot be split,
    // so it is left out of both sides rather than guessed into one.
    if (!sub) continue;
    if (isFirstTerm(sub.id, sub.member_id)) {
      newRevenueMinor += p.amount_minor;
      newTransactions += 1;
    } else {
      renewalRevenueMinor += p.amount_minor;
      renewalTransactions += 1;
    }
  }

  let startedNew = 0;
  let startedRenewal = 0;
  for (const term of startedTerms) {
    if (isFirstTerm(term.id, term.member_id)) startedNew += 1;
    else startedRenewal += 1;
  }

  const membershipRevenueMinor = sumMinor(membershipPayments);
  const membership: MembershipMetrics | null =
    membershipPayments.length === 0 && startedTerms.length === 0
      ? null
      : {
          revenueMinor: membershipRevenueMinor,
          transactions: membershipPayments.length,
          averageMinor: averageMinor(membershipRevenueMinor, membershipPayments.length),
          newRevenueMinor,
          renewalRevenueMinor,
          newTransactions,
          renewalTransactions,
          startedNew,
          startedRenewal,
          comparison: compare(membershipRevenueMinor, sumMinor(previousMembership)),
        };

  // ---- trend ----------------------------------------------------------
  const trend = buildTrend(
    succeeded,
    previousSucceeded,
    period,
    timeZone,
    weekStart,
  );

  // ---- breakdowns -----------------------------------------------------
  const sources = toSlices([
    {
      key: "membership",
      label: "Memberships",
      amountMinor: membershipRevenueMinor,
      count: membershipPayments.length,
    },
    {
      key: "other",
      label: "Other payments",
      amountMinor: sumMinor(otherPayments),
      count: otherPayments.length,
    },
  ]);

  const planTotals = new Map<string, { amountMinor: number; count: number }>();
  for (const p of membershipPayments) {
    const sub = subscriptionById.get(p.subscription_id as string);
    const name = sub?.plan_name_snapshot ?? "Membership";
    const entry = planTotals.get(name) ?? { amountMinor: 0, count: 0 };
    entry.amountMinor += p.amount_minor;
    entry.count += 1;
    planTotals.set(name, entry);
  }
  const plans = toSlices(
    [...planTotals.entries()].map(([name, v]) => ({ key: name, label: name, ...v })),
  );

  const methodTotals = new Map<string, { amountMinor: number; count: number }>();
  for (const p of succeeded) {
    const entry = methodTotals.get(p.method) ?? { amountMinor: 0, count: 0 };
    entry.amountMinor += p.amount_minor;
    entry.count += 1;
    methodTotals.set(p.method, entry);
  }
  const methods = toSlices(
    [...methodTotals.entries()].map(([key, v]) => ({ key, label: methodLabel(key), ...v })),
  );

  const statusTotals = new Map<string, { amountMinor: number; count: number }>();
  for (const p of currentRows) {
    const entry = statusTotals.get(p.status) ?? { amountMinor: 0, count: 0 };
    entry.amountMinor += p.amount_minor;
    entry.count += 1;
    statusTotals.set(p.status, entry);
  }
  const statuses: StatusSlice[] = toSlices(
    [...statusTotals.entries()].map(([key, v]) => ({
      key,
      label: STATUS_META[key as PaymentSlim["status"]].label,
      ...v,
    })),
  ).map((slice) => ({
    ...slice,
    countsAsRevenue: STATUS_META[slice.key as PaymentSlim["status"]].countsAsRevenue,
    description: STATUS_META[slice.key as PaymentSlim["status"]].description,
  }));

  const branchTotals = new Map<string, { amountMinor: number; count: number }>();
  for (const p of succeeded) {
    const entry = branchTotals.get(p.branch_id) ?? { amountMinor: 0, count: 0 };
    entry.amountMinor += p.amount_minor;
    entry.count += 1;
    branchTotals.set(p.branch_id, entry);
  }
  // Built without `toSlices` on purpose: a branch that took nothing in the
  // period still belongs in the comparison — "this branch collected ₹0" is
  // the answer an owner came to the page for, not a row to hide.
  const branches: BranchSlice[] =
    input.branches.length > 1
      ? input.branches
          .map((b) => {
            const entry = branchTotals.get(b.id);
            const amountMinor = entry?.amountMinor ?? 0;
            return {
              key: b.id,
              id: b.id,
              label: b.name,
              amountMinor,
              count: entry?.count ?? 0,
              share: totalMinor === 0 ? 0 : amountMinor / totalMinor,
            };
          })
          .sort((a, b) => b.amountMinor - a.amountMinor)
      : [];

  const currency =
    succeeded[0]?.currency ?? currentRows[0]?.currency ?? input.currency ?? "INR";

  // ---- product sales, expenses, GST, inventory snapshot ---------------
  // Entirely separate data sources from the payments scan above (Inventory
  // and Expenses, migration 0058) — none of this touches or is touched by
  // the membership/payments logic. Fetched here rather than earlier so a
  // deployment where these tables don't exist yet (isMissingTableError
  // inside each fetch) degrades to zero/null without disturbing anything
  // above, which already worked before either module existed.
  const [
    productSalesCurrent,
    productSalesPrevious,
    expensesCurrent,
    expensesPrevious,
    purchasesCurrent,
    inventorySnapshot,
  ] = await Promise.all([
    fetchInventorySalesInRange(supabase, organizationId, branchIds, period.startDate, period.endDate),
    fetchInventorySalesInRange(
      supabase,
      organizationId,
      branchIds,
      period.previous.startDate,
      period.previous.endDate,
    ),
    fetchExpensesInRange(supabase, organizationId, branchIds, period.startDate, period.endDate),
    fetchExpensesInRange(
      supabase,
      organizationId,
      branchIds,
      period.previous.startDate,
      period.previous.endDate,
    ),
    fetchInventoryPurchasesInRange(supabase, organizationId, branchIds, period.startDate, period.endDate),
    fetchInventorySnapshot(supabase, organizationId, branchIds),
  ]);

  const productRevenueMinor = sumMinor(
    productSalesCurrent.map((s) => ({ amount_minor: s.base_amount_minor })),
  );
  const productCogsMinor = productSalesCurrent.reduce((sum, s) => sum + s.total_cost_minor, 0);
  const productGstMinor = productSalesCurrent.reduce((sum, s) => sum + s.gst_amount_minor, 0);
  const previousProductRevenueMinor = sumMinor(
    productSalesPrevious.map((s) => ({ amount_minor: s.base_amount_minor })),
  );
  const product: ProductMetrics | null =
    productSalesCurrent.length === 0 && productSalesPrevious.length === 0
      ? null
      : {
          revenueMinor: productRevenueMinor,
          cogsMinor: productCogsMinor,
          grossProfitMinor: productRevenueMinor - productCogsMinor,
          unitsSold: productSalesCurrent.reduce((sum, s) => sum + s.quantity, 0),
          transactions: productSalesCurrent.length,
          averageMinor: averageMinor(productRevenueMinor, productSalesCurrent.length),
          comparison: compare(productRevenueMinor, previousProductRevenueMinor),
        };

  const expenseCategoryTotals = new Map<string, { amountMinor: number; count: number }>();
  let expensesTotalMinor = 0;
  let inventoryPurchaseCategoryMinor = 0;
  for (const e of expensesCurrent) {
    expensesTotalMinor += e.amount_minor;
    if (e.category.trim().toLowerCase() === "inventory purchase") {
      inventoryPurchaseCategoryMinor += e.amount_minor;
    }
    const entry = expenseCategoryTotals.get(e.category) ?? { amountMinor: 0, count: 0 };
    entry.amountMinor += e.amount_minor;
    entry.count += 1;
    expenseCategoryTotals.set(e.category, entry);
  }
  const previousExpensesTotalMinor = expensesPrevious.reduce((sum, e) => sum + e.amount_minor, 0);
  const expenses: ExpenseMetrics = {
    totalMinor: expensesTotalMinor,
    operatingMinor: expensesTotalMinor - inventoryPurchaseCategoryMinor,
    inventoryPurchaseCategoryMinor,
    transactions: expensesCurrent.length,
    byCategory: toSlices(
      [...expenseCategoryTotals.entries()].map(([key, v]) => ({ key, label: key, ...v })),
    ),
    comparison: compare(expensesTotalMinor, previousExpensesTotalMinor),
  };

  const gstCollectedOnMembershipsMinor = succeeded.reduce(
    (sum, p) => sum + (p.gst_amount_minor ?? 0),
    0,
  );
  const purchasesGstMinor = purchasesCurrent.reduce((sum, p) => sum + p.gst_amount_minor, 0);
  const gst: GstSummary = {
    collectedOnMembershipsMinor: gstCollectedOnMembershipsMinor,
    collectedOnProductsMinor: productGstMinor,
    collectedMinor: gstCollectedOnMembershipsMinor + productGstMinor,
    paidOnPurchasesMinor: purchasesGstMinor,
    netMinor: gstCollectedOnMembershipsMinor + productGstMinor - purchasesGstMinor,
  };

  // Every input here is already net of GST: membershipRevenueMinor/
  // otherPayments come from amount_minor minus gst_amount_minor's share
  // isn't separately tracked per row, so — matching how revenue.netMinor
  // itself already includes GST when present — grossProfit nets GST out
  // ONLY via the membership/other split's own totalMinor, which still
  // includes it. Subtracting gstCollectedOnMembershipsMinor here is what
  // turns "revenue collected" into "revenue that is actually the gym's".
  const netMembershipAndOtherRevenueMinor =
    totalMinor - refundedMinor - gstCollectedOnMembershipsMinor;
  const grossProfitMinor =
    netMembershipAndOtherRevenueMinor + productRevenueMinor - productCogsMinor;
  const profitability: Profitability = {
    grossProfitMinor,
    operatingExpensesMinor: expenses.operatingMinor,
    netProfitMinor: grossProfitMinor - expenses.operatingMinor,
  };

  const report: FinancialReport = {
    generatedAt: new Date().toISOString(),
    timeZone,
    currency,
    gymName: input.gymName,
    period: {
      kind: period.kind,
      label: period.label,
      granularity: period.granularity,
      startDate: period.startDate,
      endDate: period.endDate,
      previous: period.previous,
    },
    scope,
    revenue: {
      totalMinor,
      refundedMinor,
      netMinor: totalMinor - refundedMinor,
      refunds: refundsThisPeriod.length,
      transactions: succeeded.length,
      averageMinor: avg,
      // Compared net-to-net, so a period with heavy refunds doesn't read as
      // growth against one without.
      comparison: compare(totalMinor - refundedMinor, previousTotalMinor - previousRefundedMinor),
      transactionsComparison: compareCounts(succeeded.length, previousSucceeded.length),
      averageComparison: compare(avg, previousAvg),
      gstCollectedMinor: gstCollectedOnMembershipsMinor,
    },
    membership,
    other: { revenueMinor: sumMinor(otherPayments), transactions: otherPayments.length },
    outstanding: { pendingMinor: sumMinor(pending), pendingCount: pending.length },
    product,
    expenses,
    gst,
    inventory: inventorySnapshot,
    profitability,
    trend,
    sources,
    plans,
    methods,
    statuses,
    branches,
    insights: [],
    hasData: currentRows.length > 0,
    hasAnyHistory: (anyHistory.count ?? 0) > 0,
  };

  report.insights = buildInsights(report, branchNames);
  return report;
}

function buildTrend(
  succeeded: PaymentSlim[],
  previousSucceeded: PaymentSlim[],
  period: ResolvedPeriod,
  timeZone: string,
  weekStart: WeekStart,
): TrendPoint[] {
  const { granularity } = period;
  const keys = bucketKeysFor(period, granularity, weekStart);
  const previousKeys = bucketKeysFor(period.previous, granularity, weekStart);

  const bucket = new Map<
    string,
    { revenueMinor: number; transactions: number; membershipMinor: number; otherMinor: number }
  >();
  for (const key of keys) {
    bucket.set(key, { revenueMinor: 0, transactions: 0, membershipMinor: 0, otherMinor: 0 });
  }

  for (const p of succeeded) {
    const key = bucketKeyFor(zonedDayIso(p.paid_at, timeZone), granularity, weekStart);
    const entry = bucket.get(key);
    if (!entry) continue;
    entry.revenueMinor += p.amount_minor;
    entry.transactions += 1;
    if (p.subscription_id) entry.membershipMinor += p.amount_minor;
    else entry.otherMinor += p.amount_minor;
  }

  const previousBucket = new Map<string, number>();
  for (const key of previousKeys) previousBucket.set(key, 0);
  for (const p of previousSucceeded) {
    const key = bucketKeyFor(zonedDayIso(p.paid_at, timeZone), granularity, weekStart);
    if (previousBucket.has(key)) {
      previousBucket.set(key, (previousBucket.get(key) ?? 0) + p.amount_minor);
    }
  }
  const previousValues = previousKeys.map((k) => previousBucket.get(k) ?? 0);

  return keys.map((key, index) => {
    const entry = bucket.get(key)!;
    // Index-aligned rather than date-aligned: "the 3rd week of last quarter"
    // is the honest counterpart to "the 3rd week of this one", and periods
    // of unequal length (a part-month against a full one) have no shared
    // calendar key to match on.
    const hasPrevious = index < previousValues.length;
    return {
      key,
      label: bucketLabel(key, granularity, period),
      fullLabel: bucketFullLabel(key, granularity, period),
      ...entry,
      previousRevenueMinor: hasPrevious ? previousValues[index] : null,
      previousLabel: hasPrevious
        ? bucketFullLabel(previousKeys[index], granularity, period.previous)
        : null,
    };
  });
}

type SubscriptionSlim = { id: string; member_id: string; plan_name_snapshot: string };

async function fetchSubscriptionsByIds(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  ids: string[],
): Promise<SubscriptionSlim[]> {
  if (ids.length === 0) return [];
  const results = await Promise.all(
    chunk(ids).map((batch) =>
      supabase
        .from("member_subscriptions")
        .select("id, member_id, plan_name_snapshot")
        .eq("organization_id", organizationId)
        .in("id", batch),
    ),
  );
  const rows: SubscriptionSlim[] = [];
  for (const r of results) {
    if (r.error) throw new Error(`Failed to load memberships for the report: ${r.error.message}`);
    rows.push(...((r.data ?? []) as SubscriptionSlim[]));
  }
  return rows;
}

/** Terms that *started* inside the period — the "new memberships /
 * renewals" counts, which are about when a membership began rather than
 * when money moved. Cancelled terms are excluded: a term that was
 * superseded the same day it was sold never really started. */
async function fetchTermsStartedInPeriod(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchIds: string[],
  period: DateRange,
): Promise<{ id: string; member_id: string }[]> {
  const rows: { id: string; member_id: string }[] = [];

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("member_subscriptions")
      .select("id, member_id")
      .eq("organization_id", organizationId)
      .in("branch_id", branchIds)
      .neq("status", "cancelled")
      .is("deleted_at", null)
      .gte("start_date", period.startDate)
      .lte("start_date", period.endDate)
      .range(from, from + PAGE - 1);

    if (error) throw new Error(`Failed to load memberships for the report: ${error.message}`);
    const page = (data ?? []) as { id: string; member_id: string }[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }

  return rows;
}

/**
 * Each member's first-ever term id, across the whole organization.
 *
 * Org-wide rather than branch-scoped on purpose: a member who moved
 * branches is still a returning member, not a new one, and scoping this to
 * the selected branch would count their transfer as an acquisition. Ordered
 * by `start_date` then `created_at` so two terms starting the same day
 * resolve deterministically.
 */
async function fetchFirstTermPerMember(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberIds: string[],
): Promise<Map<string, string>> {
  const first = new Map<string, { id: string; startDate: string; createdAt: string }>();
  if (memberIds.length === 0) return new Map();

  const results = await Promise.all(
    chunk(memberIds).map((batch) =>
      supabase
        .from("member_subscriptions")
        .select("id, member_id, start_date, created_at")
        .eq("organization_id", organizationId)
        .in("member_id", batch)
        .is("deleted_at", null),
    ),
  );

  for (const r of results) {
    if (r.error) throw new Error(`Failed to load membership history: ${r.error.message}`);
    for (const row of (r.data ?? []) as {
      id: string;
      member_id: string;
      start_date: string;
      created_at: string;
    }[]) {
      const held = first.get(row.member_id);
      if (
        !held ||
        row.start_date < held.startDate ||
        (row.start_date === held.startDate && row.created_at < held.createdAt)
      ) {
        first.set(row.member_id, {
          id: row.id,
          startDate: row.start_date,
          createdAt: row.created_at,
        });
      }
    }
  }

  return new Map([...first.entries()].map(([memberId, v]) => [memberId, v.id]));
}

function emptyReport(
  input: FinancialReportInput,
  scope: ReportScope,
  hasAnyHistory: boolean,
): FinancialReport {
  const zero = compare(0, 0);
  return {
    generatedAt: new Date().toISOString(),
    timeZone: input.timeZone,
    currency: input.currency,
    gymName: input.gymName,
    period: {
      kind: input.period.kind,
      label: input.period.label,
      granularity: input.period.granularity,
      startDate: input.period.startDate,
      endDate: input.period.endDate,
      previous: input.period.previous,
    },
    scope,
    revenue: {
      totalMinor: 0,
      refundedMinor: 0,
      netMinor: 0,
      refunds: 0,
      transactions: 0,
      averageMinor: 0,
      comparison: zero,
      transactionsComparison: compareCounts(0, 0),
      averageComparison: zero,
      gstCollectedMinor: 0,
    },
    membership: null,
    other: { revenueMinor: 0, transactions: 0 },
    outstanding: { pendingMinor: 0, pendingCount: 0 },
    product: null,
    expenses: {
      totalMinor: 0,
      operatingMinor: 0,
      inventoryPurchaseCategoryMinor: 0,
      transactions: 0,
      byCategory: [],
      comparison: zero,
    },
    gst: {
      collectedOnMembershipsMinor: 0,
      collectedOnProductsMinor: 0,
      collectedMinor: 0,
      paidOnPurchasesMinor: 0,
      netMinor: 0,
    },
    inventory: null,
    profitability: { grossProfitMinor: 0, operatingExpensesMinor: 0, netProfitMinor: 0 },
    trend: [],
    sources: [],
    plans: [],
    methods: [],
    statuses: [],
    branches: [],
    insights: [],
    hasData: false,
    hasAnyHistory,
  };
}
