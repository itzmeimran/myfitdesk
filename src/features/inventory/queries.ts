import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { addDaysToIsoDate } from "@/core/dates/add-days";
import { inventoryRows, inventoryFinancialEntries, inventoryLossMinor } from "./financial-entries";
import { stockSummary } from "./status";
import { isMissingFunctionError } from "@/core/db/missing-table";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { STOCK_EXPIRY_HORIZON_DAYS } from "./status";

type ProductDatabaseRow = Database["public"]["Tables"]["inventory_products"]["Row"];
export type ProductRow = ProductDatabaseRow & ReturnType<typeof stockSummary>;
export type PurchaseRow = Database["public"]["Tables"]["inventory_purchases"]["Row"];
export type SaleRow = Database["public"]["Tables"]["inventory_sales"]["Row"];
export type TransactionRow = Database["public"]["Tables"]["inventory_transactions"]["Row"];
export type ReturnRow = Database["public"]["Tables"]["inventory_returns"]["Row"];
export type StockMovementRow = TransactionRow & {
  sale: SaleRow | null;
  returned: { quantity: number; base: number; gst: number };
  actor_name: string | null;
  detail: {
    occurred_on: string | null;
    unit_price_minor: number | null;
    total_minor: number | null;
    party: string | null;
    payment_method: string | null;
    notes: string | null;
    expiry_date: string | null;
    reference: string | null;
    expense_linked: boolean;
    receipt_path: string | null;
  } | null;
};

async function remainingBatches(supabase: SupabaseClient<Database>, organizationId: string, branchId: string, productIds: string[]) {
  const result = new Map<string, { remaining_quantity: number; expiry_date: string | null }[]>();
  for (let offset = 0; offset < productIds.length; offset += 100) {
    const rows = await inventoryRows<{ product_id: string; remaining_quantity: number; expiry_date: string | null }>("remaining batches", (from, to) => supabase
      .from("inventory_purchases").select("product_id,expiry_date,remaining_quantity")
      .eq("organization_id", organizationId).eq("branch_id", branchId).in("product_id", productIds.slice(offset, offset + 100))
      .gt("remaining_quantity", 0).order("id").range(from, to));
    for (const row of rows) result.set(row.product_id, [...(result.get(row.product_id) ?? []), row]);
  }
  return result;
}

function withBatchExpiry(row: ProductDatabaseRow, batches: Awaited<ReturnType<typeof remainingBatches>>): ProductRow {
  const today = todayIsoInTimeZone("Asia/Kolkata");
  return { ...row, ...stockSummary(row, batches.get(row.id) ?? [], today, addDaysToIsoDate(today, STOCK_EXPIRY_HORIZON_DAYS)) };
}

export async function listProductBatches(supabase: SupabaseClient<Database>, organizationId: string, branchId: string, productId: string): Promise<PurchaseRow[]> {
  return inventoryRows<PurchaseRow>("purchase batches", (from, to) => supabase.from("inventory_purchases").select("*")
    .eq("organization_id", organizationId).eq("branch_id", branchId).eq("product_id", productId).gt("remaining_quantity", 0)
    .order("expiry_date", { nullsFirst: false }).order("id").range(from, to));
}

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
    .eq("branch_id", branchId)
    .is("deleted_at", null);

  if (statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }

  query = query.order("name").order("id");
  const rows = await inventoryRows<ProductDatabaseRow>("products", (from, to) => query.range(from, to));
  const batches = await remainingBatches(supabase, organizationId, branchId, rows.map((row) => row.id));
  return rows.map((row) => withBatchExpiry(row, batches));
}

export type MemberPurchaseRow = {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  /** The category key (see features/inventory/categories.ts) — "Removed
   * product" rows (see below) carry null, since there's no live product row
   * left to read it from. */
  category: string | null;
  /** The product's own image key (inventory_products.image_path), resolved
   * into a display URL by the page via getProductImageUrls — kept as a bare
   * key here so this query doesn't need to know about presigned URLs. Null
   * for a product with no photo, or a removed one. */
  imagePath: string | null;
  quantity: number;
  unitPriceMinor: number;
  baseAmountMinor: number;
  discountMinor: number;
  gstAmountMinor: number;
  finalAmountMinor: number;
  currency: string;
  saleDate: string;
  returnedQuantity: number;
  refundedMinor: number;
};

/** Every product sale linked to this member (inventory_sales.member_id,
 * optional at the point of sale — see MemberPicker/"Purchased by") — the
 * Member Details page's own Product Purchases section. Newest first,
 * capped generously since this is a member's own history, not a branch-wide
 * report. */
export async function listMemberProductPurchases(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<MemberPurchaseRow[]> {
  const data = await inventoryRows<SaleRow & { inventory_products: { name: string; product_code: string; category: string; image_path: string | null } | null }>("member product purchases", (from, to) => supabase
    .from("inventory_sales")
    .select(
      "id, product_id, quantity, unit_price_minor, base_amount_minor, discount_minor, gst_amount_minor, final_amount_minor, currency, sale_date, inventory_products(name, product_code, category, image_path)",
    )
    .eq("organization_id", organizationId)
    .eq("member_id", memberId)
    .order("sale_date", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id").range(from, to));

  const refunds = new Map<string, { quantity: number; base: number; gst: number; discount: number; total: number }>();
  for (let offset = 0; offset < data.length; offset += 100) {
    const returns = await inventoryRows<ReturnRow>("member refunds", (from, to) => supabase.from("inventory_returns").select("*").eq("organization_id", organizationId).in("sale_id", data.slice(offset, offset + 100).map((sale) => sale.id)).order("id").range(from, to));
    for (const row of returns) {
      const previous = refunds.get(row.sale_id) ?? { quantity: 0, base: 0, gst: 0, discount: 0, total: 0 };
      refunds.set(row.sale_id, { quantity: previous.quantity + row.quantity, base: previous.base + row.base_amount_minor, gst: previous.gst + row.gst_amount_minor, discount: previous.discount + row.discount_minor, total: previous.total + row.refund_amount_minor });
    }
  }
  return (data ?? []).map((s) => {
    const refund = refunds.get(s.id);
    // A soft-deleted product (inventory_products.deleted_at, migration
    // 0060) still keeps its row here for history — inventory_transactions'
    // own on-delete-restrict FK is what guarantees a purchase can never
    // point at a product that no longer exists at all.
    const product = s.inventory_products as {
      name: string;
      product_code: string;
      category: string | null;
      image_path: string | null;
    } | null;
    return {
      id: s.id,
      productId: s.product_id,
      productName: product?.name ?? "Removed product",
      productCode: product?.product_code ?? "—",
      category: product?.category ?? null,
      imagePath: product?.image_path ?? null,
      quantity: s.quantity,
      unitPriceMinor: s.unit_price_minor,
      baseAmountMinor: s.base_amount_minor - (refund?.base ?? 0),
      discountMinor: s.discount_minor - (refund?.discount ?? 0),
      gstAmountMinor: s.gst_amount_minor - (refund?.gst ?? 0),
      finalAmountMinor: s.final_amount_minor - (refund?.total ?? 0),
      returnedQuantity: refund?.quantity ?? 0,
      refundedMinor: refund?.total ?? 0,
      currency: s.currency,
      saleDate: s.sale_date,
    };
  });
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
    .is("deleted_at", null)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load this product: ${error.message}`);
  }
  if (!data) return null;
  const expiries = await remainingBatches(supabase, organizationId, branchId, [data.id]);
  return withBatchExpiry(data, expiries);
}

/** The full stock ledger for one product, newest first — this alone is the
 * "Inventory Stock History" screen the request asks for, since every
 * purchase/sale/adjustment/damaged/expired/return is a row here. */
export async function listProductTransactions(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  productId: string,
  page = 1,
  pageSize = 25,
  type?: TransactionRow["transaction_type"],
): Promise<{ rows: StockMovementRow[]; total: number; page: number }> {
  let query = supabase.from("inventory_transactions").select("*", { count: "exact" })
    .eq("organization_id", organizationId).eq("branch_id", branchId).eq("product_id", productId);
  if (type) query = query.eq("transaction_type", type);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw new Error(`Couldn't load stock history: ${error.message}`);
  const lastPage = Math.max(1, Math.ceil((count ?? 0) / pageSize));
  if (page > lastPage) return listProductTransactions(supabase, organizationId, branchId, productId, lastPage, pageSize, type);
  const rows = data ?? [];
  const purchaseIds = rows.filter((row) => row.reference_table === "inventory_purchases" && row.reference_id).map((row) => row.reference_id as string);
  const saleIds = rows.filter((row) => row.reference_table === "inventory_sales" && row.reference_id).map((row) => row.reference_id as string);
  const actorIds = [...new Set(rows.map((row) => row.created_by).filter((id): id is string => Boolean(id)))];

  const [purchasesResult, salesResult, actorsResult] = await Promise.all([
    purchaseIds.length > 0
      ? supabase.from("inventory_purchases").select("id, unit_cost_minor, total_cost_minor, supplier, purchase_date, expiry_date, reference, notes, expense_id, receipt_path").eq("organization_id", organizationId).in("id", purchaseIds)
      : Promise.resolve({ data: [], error: null }),
    saleIds.length > 0
      ? supabase.from("inventory_sales").select("*").eq("organization_id", organizationId).in("id", saleIds)
      : Promise.resolve({ data: [], error: null }),
    actorIds.length > 0
      ? supabase.from("staff_memberships").select("user_id, first_name, last_name").eq("organization_id", organizationId).in("user_id", actorIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (purchasesResult.error && !isMissingColumnError(purchasesResult.error)) throw new Error(`Failed to load purchase details: ${purchasesResult.error.message}`);
  if (salesResult.error) throw new Error(`Failed to load sale details: ${salesResult.error.message}`);

  const returns = saleIds.length ? await inventoryRows<ReturnRow>("sale returns", (from, to) => supabase.from("inventory_returns").select("*").eq("organization_id", organizationId).eq("branch_id", branchId).in("sale_id", saleIds).order("id").range(from, to)) : [];
  const returned = new Map<string, { quantity: number; base: number; gst: number }>();
  for (const row of returns) {
    const previous = returned.get(row.sale_id) ?? { quantity: 0, base: 0, gst: 0 };
    returned.set(row.sale_id, { quantity: previous.quantity + row.quantity, base: previous.base + row.base_amount_minor, gst: previous.gst + row.gst_amount_minor });
  }
  const purchases = new Map((purchasesResult.data ?? []).map((row) => [row.id, row]));
  const sales = new Map((salesResult.data ?? []).map((row) => [row.id, row]));
  const memberIds = [...new Set([...sales.values()].map((row) => row.member_id).filter((id): id is string => Boolean(id)))];
  const membersResult = memberIds.length > 0
    ? await supabase.from("members").select("id, first_name, last_name, member_code").eq("organization_id", organizationId).in("id", memberIds)
    : { data: [], error: null };
  const members = new Map((membersResult.data ?? []).map((member) => [member.id, member]));
  const actors = new Map((actorsResult.data ?? []).map((actor) => [actor.user_id, [actor.first_name, actor.last_name].filter(Boolean).join(" ") || "Staff member"]));

  const movements = rows.map((row) => {
    const purchase = row.reference_id ? purchases.get(row.reference_id) : undefined;
    const sale = row.reference_id ? sales.get(row.reference_id) : undefined;
    const member = sale?.member_id ? members.get(sale.member_id) : undefined;
    return {
      ...row,
      sale: sale ?? null,
      returned: sale ? returned.get(sale.id) ?? { quantity: 0, base: 0, gst: 0 } : { quantity: 0, base: 0, gst: 0 },
      actor_name: row.created_by ? actors.get(row.created_by) ?? null : null,
      detail: purchase ? {
        occurred_on: purchase.purchase_date,
        unit_price_minor: purchase.unit_cost_minor,
        total_minor: purchase.total_cost_minor,
        party: purchase.supplier ? `Supplier: ${purchase.supplier}` : null,
        payment_method: null,
        notes: purchase.notes,
        expiry_date: purchase.expiry_date,
        reference: purchase.reference,
        expense_linked: Boolean(purchase.expense_id),
        receipt_path: purchase.receipt_path,
      } : sale ? {
        occurred_on: sale.sale_date,
        unit_price_minor: sale.unit_price_minor,
        total_minor: sale.final_amount_minor,
        party: member ? `${member.first_name} ${member.last_name ?? ""}`.trim() + ` · ${member.member_code}` : "Walk-in customer",
        payment_method: sale.payment_method,
        notes: sale.notes,
        expiry_date: null,
        reference: null,
        expense_linked: false,
        receipt_path: null,
      } : null,
    };
  });
  return { rows: movements, total: count ?? 0, page };
}

export async function listProductReturns(supabase: SupabaseClient<Database>, organizationId: string, branchId: string, productId: string, page = 1, pageSize = 25): Promise<{ rows: ReturnRow[]; total: number; page: number }> {
  const { data, error, count } = await supabase.from("inventory_returns").select("*", { count: "exact" })
    .eq("organization_id", organizationId).eq("branch_id", branchId).eq("product_id", productId)
    .order("created_at", { ascending: false }).order("id").range((page - 1) * pageSize, page * pageSize - 1);
  if (error && !isMissingTableError(error)) throw new Error(`Couldn't load refunds: ${error.message}`);
  const lastPage = Math.max(1, Math.ceil((count ?? 0) / pageSize));
  if (page > lastPage) return listProductReturns(supabase, organizationId, branchId, productId, lastPage, pageSize);
  return { rows: data ?? [], total: count ?? 0, page };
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

export type BranchTransactionRow = TransactionRow & { product: { name: string } | null };

/** The branch-wide stock ledger — every purchase/sale/adjustment/damaged/
 * expired/return across every product, newest first. `listProductTransactions`
 * is scoped to one product's own history page; this is the same idea without
 * the product filter, for the Financial Reports "Stock Movement" report,
 * joining the product name the same way `listRecentSales` already does. */
export async function listBranchTransactions(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  /** Instant range on `created_at` — the Financial Reports "Stock Movement"
   * report scopes this to the selected period, matching every other report
   * under that same filter bar. `null` (e.g. a product's own history page,
   * if this were ever reused there) means all time. */
  range: { fromInstant: string; toInstantExclusive: string } | null,
  page = 1,
  pageSize = 25,
): Promise<{ rows: BranchTransactionRow[]; total: number }> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("inventory_transactions")
    .select("*, product:inventory_products(name)", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId);

  if (range) query = query.gte("created_at", range.fromInstant).lt("created_at", range.toInstantExclusive);

  const { data, error, count } = await query.order("created_at", { ascending: false }).range(from, to);

  if (error) throw new Error(`Failed to load stock movement: ${error.message}`);
  return { rows: (data ?? []) as BranchTransactionRow[], total: count ?? 0 };
}

export type StockMovementSummary = {
  restockedUnits: number;
  restockedValueMinor: number;
  soldUnits: number;
  soldValueMinor: number;
  writtenOffUnits: number;
  writtenOffValueMinor: number;
  netUnits: number;
};


/** Aggregate stock movement for the period — restocked/sold/written-off
 * units and their value at recorded cost, folded from a bounded fetch (same
 * cap convention as `reports/queries.ts`'s own period-bound "extras"). Kept
 * separate from `listBranchTransactions` so the table can stay DB-paginated
 * while these KPIs see the whole period, not just the page on screen. */
export async function getStockMovementSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  range: { fromInstant: string; toInstantExclusive: string },
): Promise<StockMovementSummary> {
  const data = await inventoryRows<{ transaction_type: TransactionRow["transaction_type"]; quantity_change: number; unit_cost_minor: number | null }>("stock movement", (from, to) => supabase
    .from("inventory_transactions").select("transaction_type,quantity_change,unit_cost_minor")
    .eq("organization_id", organizationId).eq("branch_id", branchId)
    .gte("created_at", range.fromInstant).lt("created_at", range.toInstantExclusive).order("id").range(from, to));

  let restockedUnits = 0;
  let restockedValueMinor = 0;
  let soldUnits = 0;
  let soldValueMinor = 0;
  let writtenOffUnits = 0;
  let writtenOffValueMinor = 0;
  let netUnits = 0;

  for (const t of data ?? []) {
    const units = Math.abs(t.quantity_change);
    const valueMinor = units * (t.unit_cost_minor ?? 0);
    netUnits += t.quantity_change;
    if (t.transaction_type === "purchase" || t.transaction_type === "return") {
      restockedUnits += units;
      restockedValueMinor += valueMinor;
    } else if (t.transaction_type === "sale") {
      soldUnits += units;
      soldValueMinor += valueMinor;
    } else if (t.transaction_type === "damaged" || t.transaction_type === "expired" || (t.transaction_type === "adjustment" && t.quantity_change < 0)) {
      writtenOffUnits += units;
      writtenOffValueMinor += valueMinor;
    }
  }

  return { restockedUnits, restockedValueMinor, soldUnits, soldValueMinor, writtenOffUnits, writtenOffValueMinor, netUnits };
}

export type ProductSalesBreakdownRow = {
  productId: string;
  productName: string;
  unitsSold: number;
  revenueMinor: number;
  costMinor: number;
  marginMinor: number;
};

/** Period-scoped sales grouped by product — "Product Sales" report table.
 * Bounded the same way `reports/queries.ts`'s own inventory-sales fetch is
 * (this app's scale doesn't approach needing real pagination for one
 * period's sales); degrades to an empty list on a deployment that hasn't
 * applied migration 0058 yet, same convention as every other Inventory
 * query reused by Financial Reports. */
export async function getProductSalesBreakdown(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  fromIso: string,
  toIso: string,
): Promise<ProductSalesBreakdownRow[]> {
  const entries = await inventoryFinancialEntries(supabase, organizationId, [branchId], fromIso, toIso);
  const products = await listProducts(supabase, organizationId, branchId, "all");
  const names = new Map(products.map((product) => [product.id, product.name]));
  const data = entries.map((entry) => ({ ...entry, product: { name: names.get(entry.product_id) ?? "Removed product" } }));
  const totals = new Map<string, ProductSalesBreakdownRow>();
  for (const row of (data ?? []) as {
    product_id: string;
    quantity: number;
    base_amount_minor: number;
    total_cost_minor: number;
    product: { name: string } | null;
  }[]) {
    const existing = totals.get(row.product_id);
    if (existing) {
      existing.unitsSold += row.quantity;
      existing.revenueMinor += row.base_amount_minor;
      existing.costMinor += row.total_cost_minor;
    } else {
      totals.set(row.product_id, {
        productId: row.product_id,
        productName: row.product?.name ?? "Unknown product",
        unitsSold: row.quantity,
        revenueMinor: row.base_amount_minor,
        costMinor: row.total_cost_minor,
        marginMinor: 0,
      });
    }
  }

  return [...totals.values()]
    .map((r) => ({ ...r, marginMinor: r.revenueMinor - r.costMinor }))
    .sort((a, b) => b.revenueMinor - a.revenueMinor);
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
  monthLossMinor?: number;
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
): Promise<InventoryDashboardStats> {
  const { data, error } = await supabase.rpc("inventory_dashboard_stats", { p_organization_id: organizationId, p_branch_id: branchId });
  if (error && !isMissingFunctionError(error)) throw new Error(`Couldn't load inventory totals: ${error.message}`);
  if (data && typeof data === "object" && !Array.isArray(data)) return data as unknown as InventoryDashboardStats;
  // Read-only compatibility for environments awaiting 0109. Mutations require
  // the new RPCs; never fall back to an unsafe old write implementation.
  const todayIso = todayIsoInTimeZone("Asia/Kolkata");
  const monthStartIso = todayIso.slice(0, 8) + "01";
  const [products, entries, loss] = await Promise.all([
    listProducts(supabase, organizationId, branchId, "all"),
    inventoryFinancialEntries(supabase, organizationId, [branchId], monthStartIso, todayIso),
    inventoryLossMinor(supabase, organizationId, [branchId], startOfZonedDayUtcIso(monthStartIso, "Asia/Kolkata"), startOfZonedDayUtcIso(addDaysToIsoDate(todayIso, 1), "Asia/Kolkata")),
  ]);
  return {
    totalProducts: products.length, totalQuantity: products.reduce((sum, product) => sum + product.current_stock, 0),
    inventoryValueMinor: products.reduce((sum, product) => sum + product.current_stock * product.average_cost_minor, 0),
    lowStockCount: products.filter((p) => p.status === "active" && p.sellable_stock <= p.low_stock_threshold).length,
    expiringCount: products.filter((p) => p.expiring_stock > 0).length,
    todaysSalesMinor: entries.filter((entry) => entry.sale_date === todayIso).reduce((sum, entry) => sum + entry.final_amount_minor, 0),
    monthRevenueMinor: entries.reduce((sum, entry) => sum + entry.base_amount_minor, 0),
    monthProfitMinor: entries.reduce((sum, entry) => sum + entry.base_amount_minor - entry.total_cost_minor, 0),
    monthLossMinor: loss,
  };
}

export type InventoryAlertCounts = { lowStock: number; expiringSoon: number; expired: number };

/**
 * Just the two counts Overview's alert strip needs.
 *
 * Deliberately not `getInventoryDashboardStats` — that issues three queries
 * (products, today's sales, this month's sales) to compute revenue and
 * profit figures the strip never shows, and Overview already fetches six
 * things before this one. Same rows, same predicates, one query.
 */
export async function getInventoryAlertCounts(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<InventoryAlertCounts> {
  const products = await listProducts(supabase, organizationId, branchId, "all");
  return {
    lowStock: products.filter((product) => product.status === "active" && product.sellable_stock <= product.low_stock_threshold).length,
    expiringSoon: products.filter((product) => product.expiring_stock > 0).length,
    expired: products.filter((product) => product.expired_stock > 0).length,
  };
}
