import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { addDaysToIsoDate } from "@/core/dates/add-days";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";

export type ProductRow = Database["public"]["Tables"]["inventory_products"]["Row"];
export type PurchaseRow = Database["public"]["Tables"]["inventory_purchases"]["Row"];
export type SaleRow = Database["public"]["Tables"]["inventory_sales"]["Row"];
export type TransactionRow = Database["public"]["Tables"]["inventory_transactions"]["Row"];

export async function listProducts(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  statusFilter: "active" | "inactive" | "all" = "active",
): Promise<ProductRow[]> {
  let query = supabase
    .from("inventory_products")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId);

  if (statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }

  const { data, error } = await query.order("name", { ascending: true });
  if (error) {
    throw new Error(`Failed to load products: ${error.message}`);
  }
  return data ?? [];
}

export async function getProduct(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  productId: string,
): Promise<ProductRow | null> {
  const { data, error } = await supabase
    .from("inventory_products")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("id", productId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load this product: ${error.message}`);
  }
  return data;
}

/** The full stock ledger for one product, newest first — this alone is the
 * "Inventory Stock History" screen the request asks for, since every
 * purchase/sale/adjustment/damaged/expired/return is a row here. */
export async function listProductTransactions(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  productId: string,
  limit = 100,
): Promise<TransactionRow[]> {
  const { data, error } = await supabase
    .from("inventory_transactions")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(`Failed to load stock history: ${error.message}`);
  }
  return data ?? [];
}

export async function listRecentSales(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  limit = 50,
): Promise<(SaleRow & { product: { name: string } | null })[]> {
  const { data, error } = await supabase
    .from("inventory_sales")
    .select("*, product:inventory_products(name)")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(`Failed to load recent sales: ${error.message}`);
  }
  return (data ?? []) as (SaleRow & { product: { name: string } | null })[];
}

export type InventoryDashboardStats = {
  totalProducts: number;
  totalQuantity: number;
  inventoryValueMinor: number;
  lowStockCount: number;
  expiringCount: number;
  todaysSalesMinor: number;
  monthRevenueMinor: number;
  monthProfitMinor: number;
};

/** Everything the Inventory overview needs, computed server-side from a
 * bounded set of rows rather than pulling every sale into the browser to sum
 * (Phase 12's own performance rule). "This month" and "today" are both
 * resolved in the branch's own timezone — the same class of boundary bug
 * P0.1 fixed for membership counts applies here identically. */
export async function getInventoryDashboardStats(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timeZone: string,
): Promise<InventoryDashboardStats> {
  const todayIso = todayIsoInTimeZone(timeZone);
  const monthStartIso = todayIso.slice(0, 8) + "01";
  const expiryHorizonIso = addDaysToIsoDate(todayIso, 30);
  const monthStartInstant = startOfZonedDayUtcIso(monthStartIso, timeZone);

  const [productsResult, todaySalesResult, monthSalesResult] = await Promise.all([
    supabase
      .from("inventory_products")
      .select("current_stock, average_cost_minor, low_stock_threshold, expiry_date, status")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId),
    supabase
      .from("inventory_sales")
      .select("final_amount_minor")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("sale_date", todayIso),
    supabase
      .from("inventory_sales")
      .select("final_amount_minor, base_amount_minor, total_cost_minor")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .gte("created_at", monthStartInstant),
  ]);

  if (productsResult.error) throw new Error(`Failed to load inventory stats: ${productsResult.error.message}`);
  if (todaySalesResult.error) throw new Error(`Failed to load today's sales: ${todaySalesResult.error.message}`);
  if (monthSalesResult.error) throw new Error(`Failed to load this month's sales: ${monthSalesResult.error.message}`);

  const activeProducts = (productsResult.data ?? []).filter((p) => p.status === "active");
  const totalQuantity = activeProducts.reduce((sum, p) => sum + p.current_stock, 0);
  const inventoryValueMinor = activeProducts.reduce(
    (sum, p) => sum + p.current_stock * p.average_cost_minor,
    0,
  );
  const lowStockCount = activeProducts.filter(
    (p) => p.current_stock <= p.low_stock_threshold,
  ).length;
  const expiringCount = activeProducts.filter(
    (p) => p.expiry_date !== null && p.expiry_date <= expiryHorizonIso && p.expiry_date >= todayIso,
  ).length;

  const todaysSalesMinor = (todaySalesResult.data ?? []).reduce(
    (sum, s) => sum + s.final_amount_minor,
    0,
  );
  const monthRevenueMinor = (monthSalesResult.data ?? []).reduce(
    (sum, s) => sum + s.base_amount_minor,
    0,
  );
  const monthCogsMinor = (monthSalesResult.data ?? []).reduce(
    (sum, s) => sum + s.total_cost_minor,
    0,
  );

  return {
    totalProducts: activeProducts.length,
    totalQuantity,
    inventoryValueMinor,
    lowStockCount,
    expiringCount,
    todaysSalesMinor,
    monthRevenueMinor,
    monthProfitMinor: monthRevenueMinor - monthCogsMinor,
  };
}
