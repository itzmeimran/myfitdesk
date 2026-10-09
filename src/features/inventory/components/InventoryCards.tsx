"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ActionMenu } from "@/components/ActionMenu";
import { Badge, type BadgeTone } from "@/components/Badge";
import { formatMinor } from "@/core/money/format";
import { InventoryIcon, NextIcon } from "@/core/ui/icons";
import { productCategoryLabel } from "../categories";
import type { ProductRow } from "../queries";
import { AddProductSheet } from "./AddProductSheet";
import { PurchaseSheet } from "./PurchaseSheet";
import { SellButton } from "./SellButton";

function stockBadge(product: ProductRow): { label: string; tone: BadgeTone } {
  if (product.status === "inactive") return { label: "Archived", tone: "neutral" };
  if (product.sellable_stock <= 0) {
    return product.expired_stock > 0 ? { label: "Expired", tone: "danger" } : { label: "Out of stock", tone: "danger" };
  }
  if (product.sellable_stock <= product.low_stock_threshold) return { label: "Low stock", tone: "warning" };
  return { label: "In stock", tone: "success" };
}

/** What the card flags beyond its badge — only things that are really true. */
function flags(product: ProductRow): string[] {
  return [
    product.batch_stock_mismatch ? "Check stock count" : null,
    product.expired_stock > 0 ? `${product.expired_stock} expired` : null,
    product.expiring_stock > 0 ? `${product.expiring_stock} expiring soon` : null,
  ].filter((flag): flag is string => flag !== null);
}

/**
 * The imported Inventory wireframe's card view: product shot with a status
 * badge and a "⋯" menu, the stock figure over a bar with the reorder point
 * marked on it, cost / price / margin, and Sell / Receive along the bottom.
 * Sell and Receive are the same sheets the list rows open, so a sale recorded
 * from a card is exactly a sale recorded from a row.
 */
export function InventoryCards({
  products,
  imageUrls,
  isOwner,
  branchId,
  listHref,
}: {
  products: ProductRow[];
  imageUrls: Record<string, string>;
  isOwner: boolean;
  branchId: string;
  listHref: string;
}) {
  const router = useRouter();
  // The bar's scale is shared by every card in view, so two bars can be compared
  // by eye. It never drops below four reorder points, which keeps a single
  // well-stocked product from filling its whole bar.
  const scale = Math.max(1, ...products.map((product) => Math.max(product.current_stock, product.low_stock_threshold * 4)));

  return (
    <div className="flex flex-col gap-4">
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))] gap-3 md:gap-4">
        {products.map((product) => {
          const href = `/dashboard/inventory/${product.id}?branch=${branchId}&returnTo=${encodeURIComponent(listHref)}`;
          const badge = stockBadge(product);
          const margin = product.selling_price_minor - product.average_cost_minor;
          const fill = Math.min(100, (product.current_stock / scale) * 100);
          const marker = Math.min(100, (product.low_stock_threshold / scale) * 100);
          const low = product.status === "active" && product.sellable_stock <= product.low_stock_threshold;
          const extra = flags(product);
          return (
            <li key={product.id} className="flex flex-col border-[1.5px] border-line bg-paper transition-colors hover:border-ink">
              <div className="relative aspect-[4/3] overflow-hidden border-b border-line bg-sand">
                <Link href={href} tabIndex={-1} aria-hidden className="flex h-full w-full items-center justify-center">
                  {imageUrls[product.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- presigned R2 URLs expire; next/image would cache them
                    <img src={imageUrls[product.id]} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <InventoryIcon size={30} aria-hidden className="text-mute2" />
                  )}
                </Link>
                <Badge tone={badge.tone} className="absolute left-2.5 top-2.5 bg-paper">
                  {badge.label}
                </Badge>
                <div className="absolute right-2 top-2 bg-paper">
                  <ActionMenu
                    label={`More actions for ${product.name}`}
                    items={[{ key: "open", label: "Open product", icon: NextIcon, onSelect: () => router.push(href) }]}
                  />
                </div>
              </div>

              <div className="flex flex-1 flex-col gap-3 p-3.5 sm:p-4">
                <div className="flex flex-col gap-0.5">
                  <Link href={href} className="break-words text-[14.5px] font-bold leading-snug hover:text-accent">
                    {product.name}
                  </Link>
                  <span className="text-[11px] text-mute">
                    {product.product_code} · {productCategoryLabel(product.category)}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="flex items-baseline gap-1.5">
                      <strong className="font-display text-[24px] leading-none tabular-nums">{product.current_stock}</strong>
                      <span className="text-[12px] text-mute">in stock</span>
                    </span>
                    <span className="text-[11px] tabular-nums text-mute">{product.sellable_stock} sellable</span>
                  </div>
                  <div
                    role="img"
                    aria-label={`${product.current_stock} in stock, reorder at ${product.low_stock_threshold}`}
                    className="relative h-1.5 bg-sand"
                  >
                    <span className={`absolute inset-y-0 left-0 ${low ? "bg-accent" : "bg-ink"}`} style={{ width: `${fill}%` }} />
                    <span className="absolute -inset-y-[3px] w-[2px] bg-accent" style={{ left: `calc(${marker}% - 1px)` }} />
                  </div>
                  <span className="text-[11px] text-mute2">Reorder at {product.low_stock_threshold}</span>
                  {extra.length > 0 ? <span className="text-[11px] font-bold text-accent">{extra.join(" · ")}</span> : null}
                </div>

                <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-3">
                  {[
                    { label: "Cost", value: formatMinor(product.average_cost_minor, product.currency), className: "text-mute" },
                    { label: "Price", value: formatMinor(product.selling_price_minor, product.currency), className: "font-bold" },
                    { label: "Margin", value: formatMinor(margin, product.currency), className: margin < 0 ? "font-bold text-accent" : "font-bold text-positive" },
                  ].map((cell) => (
                    <div key={cell.label} className="flex min-w-0 flex-col gap-0.5">
                      <dt className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute2">{cell.label}</dt>
                      <dd className={`truncate text-[12.5px] tabular-nums ${cell.className}`}>{cell.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className={`grid gap-2 border-t border-line p-2.5 ${isOwner ? "grid-cols-2" : "grid-cols-1"}`}>
                <SellButton product={product} variant="secondary" fullWidth />
                {isOwner ? <PurchaseSheet product={product} variant="secondary" fullWidth /> : null}
              </div>
            </li>
          );
        })}

        {isOwner ? (
          <li className="flex min-h-[200px] flex-col items-center justify-center gap-2 border-[1.5px] border-dashed border-line p-4 text-center">
            <AddProductSheet branchId={branchId} label="Add product" variant="secondary" />
          </li>
        ) : null}
      </ul>
      <p className="text-right text-[11px] text-mute2">Margins shown per unit, before GST</p>
    </div>
  );
}
