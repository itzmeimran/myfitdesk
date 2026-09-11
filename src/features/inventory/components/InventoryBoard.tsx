"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import type { ProductRow } from "../queries";
import type { InventoryDashboardStats } from "../queries";
import { AddProductSheet } from "./AddProductSheet";
import { WarningIcon } from "@/core/ui/icons";
import { formatMinor } from "@/core/money/format";

type FilterKey = "active" | "low_stock" | "expiring" | "inactive";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "active", label: "In stock" },
  { key: "low_stock", label: "Low stock" },
  { key: "expiring", label: "Expiring" },
  { key: "inactive", label: "Inactive" },
];

export function InventoryBoard({
  products,
  stats,
  currency,
  isOwner,
  todayIso,
  expiryHorizonIso,
  branchSuffix,
}: {
  products: ProductRow[];
  stats: InventoryDashboardStats;
  currency: string;
  isOwner: boolean;
  todayIso: string;
  expiryHorizonIso: string;
  branchSuffix: string;
}) {
  const [filter, setFilter] = useState<FilterKey>("active");
  const [query, setQuery] = useState("");
  const panelId = useId();

  const counts = useMemo(() => {
    const active = products.filter((p) => p.status === "active");
    return {
      active: active.length,
      low_stock: active.filter((p) => p.current_stock <= p.low_stock_threshold).length,
      expiring: active.filter(
        (p) => p.expiry_date !== null && p.expiry_date <= expiryHorizonIso && p.expiry_date >= todayIso,
      ).length,
      inactive: products.filter((p) => p.status === "inactive").length,
    };
  }, [products, todayIso, expiryHorizonIso]);

  const visible = useMemo(() => {
    let list = products;
    if (filter === "active") list = list.filter((p) => p.status === "active");
    else if (filter === "low_stock") list = list.filter((p) => p.status === "active" && p.current_stock <= p.low_stock_threshold);
    else if (filter === "expiring")
      list = list.filter(
        (p) => p.status === "active" && p.expiry_date !== null && p.expiry_date <= expiryHorizonIso && p.expiry_date >= todayIso,
      );
    else if (filter === "inactive") list = list.filter((p) => p.status === "inactive");

    const trimmed = query.trim().toLowerCase();
    if (trimmed) {
      list = list.filter(
        (p) => p.name.toLowerCase().includes(trimmed) || (p.category ?? "").toLowerCase().includes(trimmed),
      );
    }
    return list;
  }, [products, filter, query, todayIso, expiryHorizonIso]);

  const tiles = [
    { label: "Total products", value: String(stats.totalProducts) },
    { label: "Total quantity", value: stats.totalQuantity.toLocaleString("en-IN") },
    { label: "Inventory value", value: formatMinor(stats.inventoryValueMinor, currency) },
    { label: "Low stock", value: String(stats.lowStockCount), tone: stats.lowStockCount > 0 ? "text-accent" : "" },
    { label: "Expiring soon", value: String(stats.expiringCount), tone: stats.expiringCount > 0 ? "text-accent" : "" },
    { label: "Today's sales", value: formatMinor(stats.todaysSalesMinor, currency) },
    { label: "This month's revenue", value: formatMinor(stats.monthRevenueMinor, currency) },
    { label: "This month's profit", value: formatMinor(stats.monthProfitMinor, currency) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="flex min-h-[92px] flex-col gap-1.5 border-[1.5px] border-line p-3">
            <span className="text-[9px] font-bold uppercase tracking-[0.12em] leading-snug text-mute">
              {t.label}
            </span>
            <span className={`font-display text-[21px] leading-none tracking-[-0.02em] ${t.tone ?? ""}`}>
              {t.value}
            </span>
          </div>
        ))}
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search products…"
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />

      <div role="tablist" aria-label="Filter products" className="flex flex-wrap border-[1.5px] border-line">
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
              className={`flex min-h-[42px] flex-1 items-center justify-center gap-1.5 border-l-[1.5px] border-line px-1.5 text-[10.5px] font-bold first:border-l-0 ${
                selected ? "bg-ink text-paper" : "text-mute hover:bg-sand hover:text-ink"
              }`}
            >
              {f.label}
              <span className={selected ? "text-paper/70" : "text-mute2"}>{counts[f.key]}</span>
            </button>
          );
        })}
      </div>

      <div id={`inventory-panel-${panelId}`} key={filter + query} className="fade-in flex flex-col gap-2.5">
        {visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
            <span className="font-display text-base">No products here</span>
            <p className="text-[12px] text-mute">
              {isOwner ? "Add a product to get started." : "Ask an owner to add a product."}
            </p>
          </div>
        ) : (
          visible.map((p) => {
            const low = p.current_stock <= p.low_stock_threshold;
            const expiringSoon =
              p.expiry_date !== null && p.expiry_date <= expiryHorizonIso && p.expiry_date >= todayIso;
            return (
              <Link
                key={p.id}
                href={`/dashboard/inventory/${p.id}${branchSuffix}`}
                className="flex items-center justify-between gap-3 border-[1.5px] border-line p-3 transition hover:border-ink"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[13px] font-bold">{p.name}</span>
                  <span className="text-[10.5px] text-mute">
                    {p.category ?? "Uncategorised"} · {formatMinor(p.selling_price_minor, p.currency)}
                  </span>
                </div>
                <div className="flex flex-shrink-0 items-center gap-2">
                  {low ? (
                    <span className="flex items-center gap-1 bg-accent/8 px-1.5 py-0.5 text-[9px] font-bold uppercase text-accent">
                      <WarningIcon size={10} aria-hidden /> Low
                    </span>
                  ) : null}
                  {expiringSoon ? (
                    <span className="flex items-center gap-1 bg-accent/8 px-1.5 py-0.5 text-[9px] font-bold uppercase text-accent">
                      Expiring
                    </span>
                  ) : null}
                  <span className="font-display text-[15px]">{p.current_stock}</span>
                </div>
              </Link>
            );
          })
        )}
      </div>

      {isOwner ? <AddProductSheet /> : null}
    </div>
  );
}
