import type { ProductRow } from "./queries";
import { productCategoryLabel } from "./categories";
export const INVENTORY_FILTERS = [
  { value: "active", label: "All active" }, { value: "attention", label: "Needs attention" },
  { value: "low_stock", label: "Low stock" }, { value: "out_of_stock", label: "Out of stock" },
  { value: "expired", label: "Expired" }, { value: "expiring", label: "Expiring soon" }, { value: "inactive", label: "Archived" },
] as const;
export type InventoryFilter = (typeof INVENTORY_FILTERS)[number]["value"];
export const INVENTORY_SORTS = [
  { value: "stock_asc", label: "Stock: low to high" }, { value: "cost_desc", label: "Cost value: high to low" },
  { value: "retail_desc", label: "Retail value: high to low" }, { value: "name_asc", label: "Name: A–Z" },
];
export function matchesInventoryFilter(product: ProductRow, filter: string): boolean {
  if (filter === "inactive") return product.status === "inactive";
  if (filter === "expired") return product.expired_stock > 0;
  if (filter === "expiring") return product.expiring_stock > 0;
  if (filter === "attention") return product.batch_stock_mismatch || product.expired_stock > 0 || product.expiring_stock > 0 || (product.status === "active" && product.sellable_stock <= product.low_stock_threshold);
  if (product.status !== "active") return false;
  if (filter === "low_stock") return product.sellable_stock > 0 && product.sellable_stock <= product.low_stock_threshold;
  if (filter === "out_of_stock") return product.sellable_stock === 0;
  return true;
}
export function inventoryView(products: ProductRow[], params: Record<string, string | undefined>) {
  const filter = INVENTORY_FILTERS.some((entry) => entry.value === params.filter) ? params.filter! as InventoryFilter : "active";
  const category = params.category ?? "all";
  const query = (params.q ?? "").slice(0, 200);
  const sort = INVENTORY_SORTS.some((entry) => entry.value === params.sort) ? params.sort! : "stock_asc";
  const pageSize = [25, 50, 100].includes(Number(params.pageSize)) ? Number(params.pageSize) : 25;
  const searched = products.filter((product) => (category === "all" || product.category === category) &&
    [product.name, product.product_code, product.sku ?? "", productCategoryLabel(product.category)].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())));
  const counts = Object.fromEntries(INVENTORY_FILTERS.map((entry) => [entry.value, searched.filter((product) => matchesInventoryFilter(product, entry.value)).length])) as Record<InventoryFilter, number>;
  const filtered = searched.filter((product) => matchesInventoryFilter(product, filter)).sort((a, b) => {
    const difference = sort === "stock_asc" ? a.sellable_stock - b.sellable_stock : sort === "cost_desc" ? b.current_stock * b.average_cost_minor - a.current_stock * a.average_cost_minor : sort === "retail_desc" ? b.current_stock * b.selling_price_minor - a.current_stock * a.selling_price_minor : 0;
    return difference || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
  const total = filtered.length;
  const page = Math.min(Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1), Math.max(1, Math.ceil(total / pageSize)));
  return { products: filtered.slice((page - 1) * pageSize, page * pageSize), counts, filter, category, query, sort, page, pageSize, total, attention: products.filter((product) => matchesInventoryFilter(product, "attention")).length };
}
export type InventoryView = ReturnType<typeof inventoryView>;
