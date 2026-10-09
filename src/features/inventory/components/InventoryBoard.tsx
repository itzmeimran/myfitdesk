"use client";
import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationPending } from "@/components/NavigationPending";
import { IconToggleGroup } from "@/components/IconToggleGroup";
import { KpiBand, KpiStrip } from "@/components/KpiBand";
import { SectionHeading } from "@/components/SectionHeading";
import { InventoryFilterSheet } from "./InventoryFilterSheet";
import { InventoryCards } from "./InventoryCards";
import { EmptyState } from "@/components/EmptyState";
import { MembersPager } from "@/features/members/components/MembersPager";
import { CardViewIcon, InventoryIcon, ListViewIcon, SearchIcon } from "@/core/ui/icons";
import { formatMinor } from "@/core/money/format";
import { productCategoryLabel } from "../categories";
import type { InventoryView } from "../view";
import type { InventoryDashboardStats } from "../queries";
import { AddProductSheet } from "./AddProductSheet";
import { SellButton } from "./SellButton";
import { PurchaseSheet } from "./PurchaseSheet";

export function InventoryBoard({ view, imageUrls, stats, monthLabel, currency, isOwner, branchSuffix }: {
  view: InventoryView; imageUrls: Record<string, string>; stats: InventoryDashboardStats;
  monthLabel: string; currency: string; isOwner: boolean; todayIso: string; branchSuffix: string;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const { navigate, pendingHref } = useNavigationPending();
  const [query, setQuery] = useState(view.query);
  const panelId = useId();
  const listHref = `${pathname}?${search.toString()}`;
  const [mode, setMode] = useState<"list" | "card">(search.get("view") === "card" ? "card" : "list");
  // The view only changes how the rows already loaded are drawn, so it flips
  // locally and just records itself in the URL (shareable, survives paging)
  // without another server round trip.
  function chooseMode(next: string) {
    const value = next === "card" ? "card" : "list";
    setMode(value);
    const params = new URLSearchParams(window.location.search);
    params.set("view", value);
    window.history.replaceState(null, "", `${pathname}?${params}`);
  }
  function resetFilters() {
    const params = new URLSearchParams(search.toString());
    for (const key of ["filter", "category", "sort"]) params.delete(key);
    params.set("page", "1");
    navigate(`${pathname}?${params}`);
  }
  const branchId = new URLSearchParams(branchSuffix).get("branch")!;
  function change(key: string, value: string) {
    const params = new URLSearchParams(search.toString());
    params.set("branch", branchId); params.set(key, value); params.set("page", "1");
    navigate(`${pathname}?${params}`);
  }
  useEffect(() => { const timer = setTimeout(() => setQuery(view.query), 0); return () => clearTimeout(timer); }, [view.query]);
  useEffect(() => {
    if (query === view.query) return;
    const timer = setTimeout(() => { const params = new URLSearchParams(search.toString()); params.set("q", query); params.set("page", "1"); params.set("branch", branchId); navigate(`${pathname}?${params}`); }, 350);
    return () => clearTimeout(timer);
  }, [query, view.query, search, navigate, pathname, branchId]);
  const netProfit = stats.monthProfitMinor - (stats.monthLossMinor ?? 0);
  return <div className="flex flex-col gap-6 md:gap-7">
    <KpiBand heroFill="accent" hero={{ label: "Inventory cost value", value: formatMinor(stats.inventoryValueMinor, currency), note: "All remaining stock, including archived and expired units" }} items={[
      { label: "Products", value: String(stats.totalProducts), note: "Active and archived" },
      { label: "Units on hand", value: String(stats.totalQuantity), note: "Physical stock before write-offs" },
      { label: "Needs attention", value: String(view.attention), tone: view.attention ? "accent" : "default", note: "Low, unavailable, expired or expiring", onActivate: () => change("filter", "attention") },
    ]} />
    <section className="flex flex-col gap-3"><SectionHeading label="Trading" badge={monthLabel} /><KpiStrip items={[
      { label: "Today’s net collected", value: formatMinor(stats.todaysSalesMinor, currency), note: "Includes GST, less today’s refunds" },
      { label: "Month net revenue", value: formatMinor(stats.monthRevenueMinor, currency), note: "Product sales less returns, excluding GST" },
      { label: "Month gross profit", value: formatMinor(stats.monthProfitMinor, currency), tone: stats.monthProfitMinor < 0 ? "accent" : stats.monthProfitMinor > 0 ? "positive" : "default", note: "After sales cost and returns" },
      { label: "Inventory losses", value: formatMinor(stats.monthLossMinor ?? 0, currency), note: `After losses: ${formatMinor(netProfit, currency)} before operating expenses` },
    ]} /></section>
    <section className="flex flex-col gap-3" aria-busy={pendingHref !== null}>
      <div className="flex flex-wrap items-center gap-2.5">
      <label className="flex min-h-[44px] min-w-full flex-1 items-center gap-2 border-[1.5px] border-line px-3 sm:min-w-[220px]"><SearchIcon size={16} aria-hidden /><input aria-label="Search products" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, product ID, category or SKU" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" /></label>
        <InventoryFilterSheet view={view} onChange={change} onReset={resetFilters} />
        <IconToggleGroup aria-label="Product view" value={mode} onChange={chooseMode} className="ml-auto" options={[{ value: "list", label: "List view", icon: ListViewIcon }, { value: "card", label: "Card view", icon: CardViewIcon }]} />
      </div>
      <div id={`inventory-${panelId}`} className={`flex flex-col ${mode === "card" ? "" : "border-t border-line"}`}>
        {!view.products.length ? <EmptyState border="bottom" title={stats.totalProducts ? "No products match this view" : "Your inventory is empty"} body={stats.totalProducts ? "Try another filter or clear your search." : "Add the products you sell at your gym."} action={!stats.totalProducts && isOwner ? <AddProductSheet branchId={branchId} label="Add your first product" variant="primary" /> : undefined} /> : mode === "card" ? <div className="pt-3"><InventoryCards products={view.products} imageUrls={imageUrls} isOwner={isOwner} branchId={branchId} listHref={listHref} /></div> : view.products.map((product) => {
          const margin = product.selling_price_minor - product.average_cost_minor;
          return <div key={product.id} className="flex flex-col gap-3 border-b border-line px-3 py-4 sm:px-4 lg:flex-row lg:items-center">
            <Link href={`/dashboard/inventory/${product.id}?branch=${branchId}&returnTo=${encodeURIComponent(listHref)}`} className="flex min-w-0 flex-1 items-start gap-3 hover:text-accent">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-line bg-sand">
                {/* Presigned private URLs are intentionally rendered without the Next image cache. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {imageUrls[product.id] ? <img src={imageUrls[product.id]} alt="" loading="lazy" className="h-full w-full object-cover" /> : <InventoryIcon size={18} aria-hidden />}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1"><strong className="break-words text-[13px]">{product.name}</strong><span className="text-[11px] text-mute">{product.product_code} · {productCategoryLabel(product.category)}{product.sku ? ` · SKU ${product.sku}` : ""}</span>
                <span className="flex flex-wrap gap-2 text-[10px] font-bold">{product.batch_stock_mismatch ? <span className="text-accent">Check stock count</span> : null}{product.status === "inactive" ? <span className="text-mute">Archived</span> : null}{product.expired_stock > 0 ? <span className="text-accent">{product.expired_stock} expired</span> : null}{product.expiring_stock > 0 ? <span className="text-on-hi">{product.expiring_stock} expiring soon</span> : null}{product.status === "active" && product.sellable_stock === 0 ? <span className="text-accent">No sellable stock</span> : product.status === "active" && product.sellable_stock <= product.low_stock_threshold ? <span className="text-accent">Low stock</span> : null}</span>
                <span className="text-[11px] text-mute">Cost {formatMinor(product.average_cost_minor, product.currency)} · Price {formatMinor(product.selling_price_minor, product.currency)} · <span className={margin < 0 ? "text-accent" : "text-positive"}>Margin {formatMinor(margin, product.currency)} / unit before GST</span></span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1"><strong className="font-display text-[18px]">{product.current_stock}</strong><span className="text-[10px] text-mute">on hand</span><span className="text-[10px] text-mute">{product.sellable_stock} sellable</span></span>
            </Link>
            <div className="flex gap-2 pl-14 lg:pl-0"><SellButton product={product} size="sm" />{isOwner ? <PurchaseSheet product={product} size="sm" /> : null}</div>
          </div>;
        })}
      </div>
      <MembersPager total={view.total} page={view.page} pageSize={view.pageSize} pageSizes={[25, 50, 100]} unit="products" alwaysShow />
    </section>
  </div>;
}
