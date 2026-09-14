import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type ExpenseRow = Database["public"]["Tables"]["expenses"]["Row"];
export type RecurringExpenseRow = Database["public"]["Tables"]["recurring_expenses"]["Row"];

/** `range` null means all time (capped at `limit`); a range means
 * `expense_date` between those two ISO dates inclusive. Bounded either way
 * — Phase 12's own performance rule, never pull every expense ever recorded
 * into the browser just to show a list. */
export async function listExpenses(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  range: { fromIso: string; toIso: string } | null,
  limit = 200,
): Promise<ExpenseRow[]> {
  let query = supabase
    .from("expenses")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId);

  if (range) {
    query = query.gte("expense_date", range.fromIso).lte("expense_date", range.toIso);
  }

  const { data, error } = await query.order("expense_date", { ascending: false }).limit(limit);
  if (error) {
    throw new Error(`Failed to load expenses: ${error.message}`);
  }
  return data ?? [];
}

export type ExpenseMonthSummary = {
  /** Everything recorded this month, GST included — what actually left the
   * till, not an operating-expenses subtotal. */
  totalMinor: number;
  transactions: number;
  currency: string;
};

export const EMPTY_EXPENSE_MONTH: ExpenseMonthSummary = {
  totalMinor: 0,
  transactions: 0,
  currency: "INR",
};

/**
 * This calendar month's recorded spend for one branch, for Overview's
 * Collected card.
 *
 * `total_amount_minor` (not `amount_minor`) is the figure: it is the one
 * that includes GST, and GST paid on an expense is money the gym handed
 * over like any other.
 *
 * Scoped by `expense_date` — the date the owner recorded the expense as
 * happening — which is a plain `date`, so unlike `payments.paid_at` there is
 * no timestamptz boundary to resolve. The month start still comes from the
 * branch's own timezone, so "this month" means the same thing here as it
 * does on the Collected figure sitting beside it.
 *
 * Deliberately NOT the same number as the Financial Reports profit line:
 * that one excludes "Inventory Purchase" (its cost reaches profit through
 * COGS when the stock sells) and counts product revenue too. This is cash
 * out, and the card labels it that way rather than calling it profit.
 */
export async function getExpenseMonthSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  monthStartIso: string,
): Promise<ExpenseMonthSummary> {
  const { data, error } = await supabase
    .from("expenses")
    .select("total_amount_minor, currency")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .gte("expense_date", monthStartIso);

  // Expenses are owner-only (migration 0058) and may not be migrated on a
  // given deployment — an empty summary is the honest answer either way, and
  // the card renders as it always did when there is nothing to show.
  if (error) return EMPTY_EXPENSE_MONTH;

  const rows = data ?? [];
  return {
    totalMinor: rows.reduce((sum, e) => sum + e.total_amount_minor, 0),
    transactions: rows.length,
    currency: rows[0]?.currency ?? "INR",
  };
}

export async function getExpense(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  expenseId: string,
): Promise<ExpenseRow | null> {
  const { data, error } = await supabase
    .from("expenses")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("id", expenseId)
    .maybeSingle();

  if (error) throw new Error(`Failed to load this expense: ${error.message}`);
  return data;
}

export async function listRecurringExpenses(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<RecurringExpenseRow[]> {
  const { data, error } = await supabase
    .from("recurring_expenses")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .order("active", { ascending: false })
    .order("category", { ascending: true });

  if (error) throw new Error(`Failed to load recurring expenses: ${error.message}`);
  return data ?? [];
}
