import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

export type InventoryFinancialEntry = {
  product_id: string; base_amount_minor: number; final_amount_minor: number;
  discount_minor: number; total_cost_minor: number; gst_amount_minor: number;
  quantity: number;
  payment_method: Database["public"]["Tables"]["inventory_sales"]["Row"]["payment_method"];
  sale_date: string;
};

type PageResult = { data: unknown[] | null; error: { message: string; code?: string | null } | null };
export async function inventoryRows<T>(what: string, query: (from: number, to: number) => PromiseLike<PageResult>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ;) {
    const { data, error } = await query(from, from + 499);
    if (error) {
      if (isMissingTableError(error)) return [];
      throw new Error(`Couldn't load ${what}: ${error.message}`);
    }
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length === 0) return rows;
    from += batch.length; // Respect smaller server caps without dropping later rows.
  }
}

/** Refunds are negative financial entries on their own IST event date.
 * Historical sales stay immutable and partial-return rounding stays in SQL. */
export async function inventoryFinancialEntries(
  supabase: SupabaseClient<Database>, organizationId: string, branchIds: string[], fromIso: string, toIso: string,
): Promise<InventoryFinancialEntry[]> {
  const [sales, returns] = await Promise.all([
    inventoryRows<InventoryFinancialEntry>("product sales", (from, to) => supabase.from("inventory_sales")
      .select("product_id,base_amount_minor,final_amount_minor,discount_minor,total_cost_minor,gst_amount_minor,quantity,payment_method,sale_date")
      .eq("organization_id", organizationId).in("branch_id", branchIds).gte("sale_date", fromIso).lte("sale_date", toIso)
      .order("id").range(from, to)),
    inventoryRows<Database["public"]["Tables"]["inventory_returns"]["Row"]>("product returns", (from, to) => supabase.from("inventory_returns")
      .select("*").eq("organization_id", organizationId).in("branch_id", branchIds).gte("return_date", fromIso).lte("return_date", toIso)
      .order("id").range(from, to)),
  ]);
  return [...sales, ...returns.map((row) => ({
    product_id: row.product_id, base_amount_minor: -row.base_amount_minor, final_amount_minor: -row.refund_amount_minor,
    discount_minor: -row.discount_minor, total_cost_minor: -row.total_cost_minor, gst_amount_minor: -row.gst_amount_minor,
    quantity: -row.quantity, payment_method: row.payment_method, sale_date: row.return_date,
  }))];
}

/** Negative corrections, damage and expiry are inventory losses. Purchases,
 * sales and returns are handled through their financial entries, once only. */
export async function inventoryLossMinor(
  supabase: SupabaseClient<Database>, organizationId: string, branchIds: string[], fromInstant: string, toInstant: string,
): Promise<number> {
  const rows = await inventoryRows<{ quantity_change: number; unit_cost_minor: number | null }>("inventory losses", (from, to) => supabase
    .from("inventory_transactions").select("quantity_change,unit_cost_minor")
    .eq("organization_id", organizationId).in("branch_id", branchIds)
    .in("transaction_type", ["damaged", "expired", "adjustment"]).lt("quantity_change", 0)
    .gte("created_at", fromInstant).lt("created_at", toInstant).order("id").range(from, to));
  return rows.reduce((sum, row) => sum - row.quantity_change * (row.unit_cost_minor ?? 0), 0);
}
