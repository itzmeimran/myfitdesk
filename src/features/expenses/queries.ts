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
