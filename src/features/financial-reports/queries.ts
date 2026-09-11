import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { periodInstantRange, sumMinor } from "@/features/reports/queries";
import type { DateRange } from "@/features/reports/period";
import { listExpenses } from "@/features/expenses/queries";
import { getOverviewStats } from "@/features/dashboard/queries";
import { methodLabel } from "@/features/payments/method-label";

/**
 * Data sources for the two Financial Reports that need more than one branch
 * or more than one table — everything else in the navigator is built from
 * `getFinancialReport()` (reports/queries.ts) plus the targeted queries
 * added to `payments/queries.ts` and `inventory/queries.ts`.
 */

export type BranchComparisonRow = {
  branchId: string;
  branchName: string;
  activeMembers: number;
  revenueMinor: number;
  expensesMinor: number;
  netProfitMinor: number;
};

/** Revenue + expenses + active members, per branch, for the resolved period
 * — "Branch Comparison". Deliberately spans every branch the caller can see
 * regardless of the page's own branch/scope filter, since a single-branch
 * view of this report answers nothing; bounded by branch count, which is
 * small, so one query trio per branch is cheap. Each branch's revenue window
 * is computed in *that branch's own* timezone (matches `getBranchStats`'
 * same reasoning) rather than one shared boundary. */
export async function getBranchComparison(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branches: { id: string; name: string; timezone: string }[],
  period: DateRange,
): Promise<BranchComparisonRow[]> {
  const rows = await Promise.all(
    branches.map(async (b) => {
      const range = periodInstantRange(period, b.timezone);
      const [paymentsResult, expenseRows, overview] = await Promise.all([
        supabase
          .from("payments")
          .select("amount_minor")
          .eq("organization_id", organizationId)
          .eq("branch_id", b.id)
          .in("status", ["succeeded", "refunded"])
          .gte("paid_at", range.fromInstant)
          .lt("paid_at", range.toInstantExclusive),
        listExpenses(supabase, organizationId, b.id, { fromIso: period.startDate, toIso: period.endDate }, 5000),
        getOverviewStats(supabase, organizationId, b.id, b.timezone),
      ]);

      if (paymentsResult.error) {
        throw new Error(`Failed to load branch comparison: ${paymentsResult.error.message}`);
      }

      const revenueMinor = sumMinor(paymentsResult.data ?? []);
      const expensesMinor = expenseRows.reduce((sum, e) => sum + e.amount_minor, 0);

      return {
        branchId: b.id,
        branchName: b.name,
        activeMembers: overview.activeMembers,
        revenueMinor,
        expensesMinor,
        netProfitMinor: revenueMinor - expensesMinor,
      };
    }),
  );

  return rows.sort((a, b) => b.revenueMinor - a.revenueMinor);
}

export type LedgerEntry = {
  key: string;
  date: string;
  description: string;
  direction: "in" | "out";
  amountMinor: number;
};

const LEDGER_CAP = 1000;

/**
 * Every real money movement in the period, merged into one chronological
 * list — payments collected ("in", dated `paid_at`) and refunds paid back
 * ("out", dated `refunded_at` — a separate event from the original
 * collection, which still shows its own "in" entry) plus recorded expenses
 * ("out", dated `expense_date`). Paginated in memory: two bounded fetches
 * (capped like every other period-bound "extras" query in this app) merged
 * and sliced, since the two sources can't share one ORDER BY/LIMIT.
 */
export async function getTransactionLedger(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timeZone: string,
  period: DateRange,
  page = 1,
  pageSize = 25,
): Promise<{ rows: LedgerEntry[]; total: number }> {
  const range = periodInstantRange(period, timeZone);

  const [collectedResult, refundedResult, expenseRows] = await Promise.all([
    supabase
      .from("payments")
      .select("id, amount_minor, method, paid_at")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .in("status", ["succeeded", "refunded"])
      .gte("paid_at", range.fromInstant)
      .lt("paid_at", range.toInstantExclusive)
      .limit(LEDGER_CAP),
    supabase
      .from("payments")
      .select("id, amount_minor, method, refunded_at")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "refunded")
      .not("refunded_at", "is", null)
      .gte("refunded_at", range.fromInstant)
      .lt("refunded_at", range.toInstantExclusive)
      .limit(LEDGER_CAP),
    listExpenses(supabase, organizationId, branchId, { fromIso: period.startDate, toIso: period.endDate }, LEDGER_CAP),
  ]);

  if (collectedResult.error) throw new Error(`Failed to load the ledger: ${collectedResult.error.message}`);
  if (refundedResult.error) throw new Error(`Failed to load the ledger: ${refundedResult.error.message}`);

  const entries: LedgerEntry[] = [];

  for (const p of collectedResult.data ?? []) {
    entries.push({
      key: `in-${p.id}`,
      date: p.paid_at,
      description: `Payment · ${methodLabel(p.method)}`,
      direction: "in",
      amountMinor: p.amount_minor,
    });
  }

  for (const p of refundedResult.data ?? []) {
    entries.push({
      key: `out-refund-${p.id}`,
      date: p.refunded_at as string,
      description: `Refund · ${methodLabel(p.method)}`,
      direction: "out",
      amountMinor: p.amount_minor,
    });
  }

  for (const e of expenseRows) {
    entries.push({
      key: `out-expense-${e.id}`,
      date: e.expense_date,
      description: e.description ? `${e.category} — ${e.description}` : e.category,
      direction: "out",
      amountMinor: e.total_amount_minor,
    });
  }

  entries.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const total = entries.length;
  const from = (page - 1) * pageSize;
  return { rows: entries.slice(from, from + pageSize), total };
}
