import type { ProductCategoryKey } from "@/core/db/database.types";

/** The fixed product category list — enforced by inventory_products'
 * check constraint (migration 0060), so this is the only place a label
 * lives. The stored value is the key; never store or compare the label. */
export const PRODUCT_CATEGORIES: readonly { value: ProductCategoryKey; label: string }[] = [
  { value: "supplements", label: "Supplements" },
  { value: "apparels", label: "Apparels" },
  { value: "snacks", label: "Snacks" },
  { value: "equipments", label: "Equipments" },
  { value: "other", label: "Other" },
];

export const PRODUCT_CATEGORY_KEYS = PRODUCT_CATEGORIES.map((c) => c.value) as [
  ProductCategoryKey,
  ...ProductCategoryKey[],
];

export function productCategoryLabel(key: string | null | undefined): string {
  return PRODUCT_CATEGORIES.find((c) => c.value === key)?.label ?? "Other";
}
