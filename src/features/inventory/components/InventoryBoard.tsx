"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import type { ProductRow } from "../queries";
import type { InventoryDashboardStats } from "../queries";
import { InventoryIcon, SearchIcon, WarningIcon, NextPageIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { Select } from "@/components/Select";
import { SectionHeading } from "@/components/SectionHeading";
import { KpiBand, KpiStrip } from "@/components/KpiBand";
import { PRODUCT_CATEGORIES, productCategoryLabel } from "../categories";
import { formatMinor } from "@/core/money/format";
import { AddProductSheet } from "./AddProductSheet";
import { isExpiringSoon } from "../status";

type FilterKey = "active" | "low_stock" | "out_of_stock" | "expiring" | "inactive";
type SortKey = "stock_asc" | "value_desc" | "name_asc";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "active", label: "In stock" },
  { key: "low_stock", label: "Low stock" },
  { key: "out_of_stock", label: "Out of stock" },
  { key: "expiring", label: "Expiring" },
  { key: "inactive", label: "Inactive" },
];

const SORTS: { value: SortKey; label: string }[] = [
  { value: "stock_asc", label: "Sort: Stock, low to high" },
  { value: "value_desc", label: "Sort: Value, high to low" },
  { value: "name_asc", label: "Sort: Name A–Z" },
];

/** The product table's column track. Four figure columns only appear once
 * there is room for them (the design's `isWide`); below that the row is name
 * + on-hand, which is what a phone can read without a horizontal scroll. */
const GRID_WIDE = "xl:grid-cols-[minmax(220px,2.2fr)_112px_112px_86px_118px]";
const GRID_NARROW = "grid-cols-[minmax(0,1fr)_auto]";

export function InventoryBoard({
  products,
  imageUrls,
  stats,
  monthLabel,
  currency,
  isOwner,
  todayIso,
  expiryHorizonIso,
  branchSuffix,
}: {
  products: ProductRow[];
  /** product id -> presigned R2 URL, only for products that have an image. */
  imageUrls: Record<string, string>;
  stats: InventoryDashboardStats;
  /** e.g. "September 2026", resolved in the branch's own timezone. */
  monthLabel: string;
  currency: string;
  isOwner: boolean;
  todayIso: string;
  expiryHorizonIso: string;
  branchSuffix: string;
}) {
  const [filter, setFilter] = useState<FilterKey>("active");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<SortKey>("stock_asc");
  const panelId = useId();

  const counts = useMemo(() => {
    const active = products.filter((p) => p.status === "active");
    return {
      active: active.length,
      low_stock: active.filter((p) => p.current_stock > 0 && p.current_stock <= p.low_stock_threshold).length,
      out_of_stock: active.filter((p) => p.current_stock === 0).length,
      expiring: active.filter((p) => isExpiringSoon(p, todayIso, expiryHorizonIso)).length,
      inactive: products.filter((p) => p.status === "inactive").length,
    };
  }, [products, todayIso, expiryHorizonIso]);

  /** "2 supplements, 1 snack" — the design's note under PRODUCTS, built from
   * the products actually on this branch rather than a fixed sentence. */
  const categoryNote = useMemo(() => {
    const active = products.filter((p) => p.status === "active");
    if (active.length === 0) return null;
    const counted = new Map<string, number>();
    for (const p of active) counted.set(p.category, (counted.get(p.category) ?? 0) + 1);
    return [...counted.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([key, n]) => {
        const label = productCategoryLabel(key).toLowerCase();
        // The category labels are plural ("supplements", "snacks"), so a
        // single product reads "1 snacks" unless the s comes off.
        return `${n} ${n === 1 ? label.replace(/s$/, "") : label}`;
      })
      .join(", ");
  }, [products]);

  const visible = useMemo(() => {
    let list = products;
    if (filter === "active") list = list.filter((p) => p.status === "active");
    else if (filter === "low_stock")
      list = list.filter((p) => p.status === "active" && p.current_stock > 0 && p.current_stock <= p.low_stock_threshold);
    else if (filter === "out_of_stock") list = list.filter((p) => p.status === "active" && p.current_stock === 0);
    else if (filter === "expiring")
      list = list.filter(
        (p) =>
          p.status === "active" && isExpiringSoon(p, todayIso, expiryHorizonIso),
      );
    else if (filter === "inactive") list = list.filter((p) => p.status === "inactive");

    if (category !== "all") list = list.filter((p) => p.category === category);

    const trimmed = query.trim().toLowerCase();
    if (trimmed) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(trimmed) ||
          p.product_code.toLowerCase().includes(trimmed) ||
          productCategoryLabel(p.category).toLowerCase().includes(trimmed) ||
          (p.sku ?? "").toLowerCase().includes(trimmed),
      );
    }

    const sorted = [...list];
    if (sort === "stock_asc") sorted.sort((a, b) => a.current_stock - b.current_stock);
    else if (sort === "value_desc")
      sorted.sort((a, b) => b.selling_price_minor * b.current_stock - a.selling_price_minor * a.current_stock);
    else sorted.sort((a, b) => a.name.localeCompare(b.name));
    return sorted;
  }, [products, filter, category, query, sort, todayIso, expiryHorizonIso]);

  const needsAttention = products.filter((p) => p.status === "active" && (p.current_stock <= p.low_stock_threshold || isExpiringSoon(p, todayIso, expiryHorizonIso))).length;

  return (
    <div className="flex flex-col gap-6 md:gap-7">
      <KpiBand
        heroFill="accent"
        hero={{
          label: "Inventory value",
          value: formatMinor(stats.inventoryValueMinor, currency),
          note: `At average cost across ${stats.totalQuantity.toLocaleString("en-IN")} unit${
            stats.totalQuantity === 1 ? "" : "s"
          }`,
        }}
        items={[
          { label: "Products", value: String(stats.totalProducts), note: categoryNote },
          {
            label: "Units on hand",
            value: stats.totalQuantity.toLocaleString("en-IN"),
            note: "Across all categories",
          },
          {
            label: "Needs attention",
            value: String(needsAttention),
            tone: needsAttention > 0 ? "accent" : "default",
            note: `${counts.low_stock} low · ${counts.out_of_stock} out · ${counts.expiring} expiring`,
            onActivate: needsAttention > 0 ? () => setFilter(counts.out_of_stock > 0 ? "out_of_stock" : counts.low_stock > 0 ? "low_stock" : "expiring") : undefined,
          },
        ]}
      />

      <section className="flex flex-col gap-3">
        <SectionHeading label="Trading" badge={monthLabel} />
        <KpiStrip
          items={[
            { label: "Today's sales", value: formatMinor(stats.todaysSalesMinor, currency) },
            {
              label: "Month revenue",
              value: formatMinor(stats.monthRevenueMinor, currency),
              note: "From product sales only",
            },
            {
              label: "Month profit",
              value: formatMinor(stats.monthProfitMinor, currency),
              tone: stats.monthProfitMinor > 0 ? "positive" : "default",
              note:
                stats.monthRevenueMinor > 0
                  ? `${((stats.monthProfitMinor / stats.monthRevenueMinor) * 100).toFixed(1)}% blended margin`
                  : "No product sales this month",
            },
          ]}
        />
      </section>

      <section className="flex flex-col">
        <div className="grid grid-cols-1 gap-2.5 pb-4 lg:grid-cols-[minmax(0,1fr)_180px_210px] lg:items-center">
          <label className="flex min-h-[42px] min-w-0 items-center gap-2.5 border-[1.5px] border-line bg-paper px-3.5">
            <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute2" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search products, product ID, categories or SKUs"
              aria-label="Search products"
              className="w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute2"
            />
          </label>
          <Select
            value={category}
            onChange={setCategory}
            options={[{ value: "all", label: "All categories" }, ...PRODUCT_CATEGORIES]}
            aria-label="Filter by category"
            className="sm:w-[180px]"
          />
          <Select
            value={sort}
            onChange={(v) => setSort(v as SortKey)}
            options={SORTS}
            aria-label="Sort products"
            className="sm:w-[210px]"
          />
        </div>

        {/* Tabs: an underline row, scrollable sideways on a phone rather than
            wrapping into a second line of half-width buttons. */}
        <div role="tablist" aria-label="Filter products" className="flex gap-1 overflow-x-auto border-b-[1.5px] border-line">
          {FILTERS.map((f) => {
            const selected = filter === f.key;
            return (
              <button
                key={f.key}
                role="tab"
                type="button"
                aria-selected={selected}
                aria-controls={`inventory-panel-${panelId}`}
                onClick={() => setFilter(f.key)}
                className={`-mb-[1.5px] flex flex-shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-[12.5px] transition-colors ${
                  selected ? "border-accent font-bold text-ink" : "border-transparent text-mute hover:text-ink"
                }`}
              >
                {f.label}
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-bold ${
                    selected ? "bg-accent text-paper" : "bg-sand text-mute"
                  }`}
                >
                  {counts[f.key]}
                </span>
              </button>
            );
          })}
        </div>

        {/* Column header — hidden below lg, where the row is only name + qty. */}
        <div
          className={`hidden gap-4 border-b-[1.5px] border-line px-4 py-3.5 text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute2 xl:grid ${GRID_WIDE}`}
        >
          <span>Product</span>
          <span className="text-right">Avg. cost</span>
          <span className="text-right">Sells for</span>
          <span className="text-right">Margin</span>
          <span className="text-right">On hand</span>
        </div>

        <div id={`inventory-panel-${panelId}`} key={filter + category + query + sort} className="fade-in flex flex-col">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 border-b-[1.5px] border-line px-6 py-14 text-center">
              <span className="font-display text-base">{products.length === 0 ? "Your inventory is empty" : "No products match this view"}</span>
              <p className="text-[12px] text-mute">
                {products.length === 0 ? "Add supplements, drinks, merchandise or other products you sell at your gym." : "Try another filter or clear your search."}
              </p>
              {products.length === 0 && isOwner ? <AddProductSheet label="Add your first product" className="mt-2 flex min-h-[42px] items-center justify-center gap-2 bg-hi px-4 text-[11px] font-bold uppercase tracking-[0.1em] text-ink" /> : null}
            </div>
          ) : (
            visible.map((p) => {
              const out = p.current_stock === 0;
              const low = p.current_stock > 0 && p.current_stock <= p.low_stock_threshold;
              const expiringSoon = isExpiringSoon(p, todayIso, expiryHorizonIso);
              const margin =
                p.selling_price_minor > 0
                  ? `${(((p.selling_price_minor - p.average_cost_minor) / p.selling_price_minor) * 100).toFixed(1)}%`
                  : "—";
              return (
                <Link
                  key={p.id}
                  href={`/dashboard/inventory/${p.id}${branchSuffix}`}
                  className={`grid items-center gap-4 border-b border-line bg-paper px-4 py-3.5 transition-colors hover:bg-sand/50 ${GRID_NARROW} ${GRID_WIDE}`}
                >
                  <span className="flex min-w-0 items-center gap-3.5">
                    <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-line bg-sand">
                      {imageUrls[p.id] ? (
                        // eslint-disable-next-line @next/next/no-img-element -- presigned R2 URLs expire; next/image would cache them
                        <img src={imageUrls[p.id]} alt="" loading="lazy" className="h-full w-full object-cover" />
                      ) : (
                        <InventoryIcon size={18} aria-hidden className="text-mute2" />
                      )}
                    </span>
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[13.5px] font-bold tracking-[-0.01em]">{p.name}</span>
                        {out ? (
                          <span className="flex flex-shrink-0 items-center gap-1 bg-accent/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-accent"><WarningIcon size={10} aria-hidden /> Out of stock</span>
                        ) : low ? (
                          <span className="flex flex-shrink-0 items-center gap-1 bg-accent/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-accent">
                            <WarningIcon size={10} aria-hidden /> Low stock
                          </span>
                        ) : null}
                        {expiringSoon ? (
                          <span className="flex-shrink-0 bg-hi px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-on-hi">
                            Expiring
                          </span>
                        ) : null}
                      </span>
                      <span className="truncate text-[11px] text-mute">
                        {p.product_code} · {productCategoryLabel(p.category)} ·{" "}
                        {formatMinor(p.selling_price_minor * p.current_stock, p.currency)} on shelf
                      </span>
                    </span>
                  </span>
                  <span className="hidden text-right text-[12.5px] tabular-nums text-mute xl:block">
                    {formatMinor(p.average_cost_minor, p.currency)}
                  </span>
                  <span className="hidden text-right text-[12.5px] font-bold tabular-nums xl:block">
                    {formatMinor(p.selling_price_minor, p.currency)}
                  </span>
                  <span className="hidden text-right text-[12px] font-bold tabular-nums text-[#0a8a6f] xl:block">
                    {margin}
                  </span>
                  <span className="flex items-center justify-end gap-3">
                    <span
                      className={`font-display text-[18px] leading-none tabular-nums ${low ? "text-accent" : ""}`}
                    >
                      {p.current_stock} <span className="font-sans text-[10px] font-bold uppercase tracking-[0.06em]">units</span>
                    </span>
                    <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
                  </span>
                </Link>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
