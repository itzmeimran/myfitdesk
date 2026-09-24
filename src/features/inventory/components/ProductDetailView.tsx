"use client";

import Link from "next/link";
import type { ProductRow, StockMovementRow, TransactionRow } from "../queries";
import { PurchaseSheet } from "./PurchaseSheet";
import { SaleSheet } from "./SaleSheet";
import { AdjustmentSheet } from "./AdjustmentSheet";
import { EditProductSheet } from "./EditProductSheet";
import { DeleteProductButton } from "./DeleteProductButton";
import { productCategoryLabel } from "../categories";
import { setProductStatus } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SectionHeading } from "@/components/SectionHeading";
import { KpiBand } from "@/components/KpiBand";
import { formatMinor } from "@/core/money/format";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_ICON_DANGER } from "@/core/ui/button-styles";
import {
  ArchiveIcon,
  UnarchiveIcon,
  BackIcon,
  InventoryIcon,
} from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const TYPE_LABEL: Record<TransactionRow["transaction_type"], string> = {
  purchase: "Purchase received",
  sale: "Sale",
  adjustment: "Correction",
  damaged: "Damaged",
  expired: "Expired",
  return: "Return",
};

/** The three big buttons under the KPI band share one track, so each is the
 * same width and they wrap as whole buttons rather than stretching. */
const ACTION_ROW = "grid grid-cols-1 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(190px,1fr))]";
const ACTION_BUTTON = "min-h-[52px] w-full text-[13px]";

export function ProductDetailView({
  product,
  imageUrl,
  transactions,
  receiptUrls,
  isOwner,
  canSell,
  branchSuffix,
  timeZone,
}: {
  product: ProductRow;
  imageUrl: string | null;
  transactions: StockMovementRow[];
  receiptUrls: Record<string, string>;
  isOwner: boolean;
  canSell: boolean;
  branchSuffix: string;
  timeZone: string;
}) {
  const low = product.current_stock <= product.low_stock_threshold;
  const marginMinor = product.selling_price_minor - product.average_cost_minor;
  const shelfValueMinor = product.selling_price_minor * product.current_stock;
  // Real stored fields the design's header has no slot for — shown quietly
  // rather than dropped, since a gym that recorded a supplier or an expiry
  // date still needs to see it.
  const meta = [
    product.supplier ? `Supplier ${product.supplier}` : null,
    (product.next_batch_expiry ?? product.expiry_date) ? `Next expiry ${product.next_batch_expiry ?? product.expiry_date}` : null,
    product.gst_enabled ? `GST ${product.gst_percent}%` : null,
  ].filter((x): x is string => x !== null);

  return (
    <div className="flex flex-col gap-6 md:gap-7">
      <Link
        href={`/dashboard/inventory${branchSuffix}`}
        className="flex w-fit items-center gap-2 text-[12px] font-bold text-mute transition-colors hover:text-accent"
      >
        <BackIcon size={ICON_SIZE.button} aria-hidden /> All products
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-start gap-4 md:gap-5">
          <div className="flex h-[72px] w-[72px] flex-shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-line bg-sand md:h-[92px] md:w-[92px]">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- presigned R2 URLs expire; next/image would cache them
              <img src={imageUrl} alt={product.name} className="h-full w-full object-cover" />
            ) : (
              <InventoryIcon size={26} aria-hidden className="text-mute2" />
            )}
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-mute2">
              Inventory · {productCategoryLabel(product.category)}
            </span>
            <h1 className="mt-2 font-display text-[24px] leading-[1.05] tracking-[-0.025em] md:text-[32px]">
              {product.name}
            </h1>
            <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
              <span
                className={`flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] ${
                  product.status === "active" ? "bg-[#0a8a6f]/12 text-[#0a8a6f]" : "bg-sand text-mute"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    product.status === "active" ? "bg-[#0a8a6f]" : "bg-mute2"
                  }`}
                  aria-hidden
                />
                {product.status}
              </span>
              <span className="text-[11.5px] text-mute">
                {product.product_code} · {product.sku ? `SKU ${product.sku} · ` : ""}
                added{" "}
                {new Date(product.created_at).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  timeZone,
                })}
              </span>
            </div>
          </div>
        </div>

        {isOwner ? (
          <div className="flex flex-wrap items-center gap-2">
            <EditProductSheet
              product={product}
              imageUrl={imageUrl}
              className={`${BTN_SECONDARY} min-h-[38px] px-3.5 text-[12px]`}
            />
            <form action={setProductStatus}>
              <input type="hidden" name="productId" value={product.id} />
              <input type="hidden" name="status" value={product.status === "active" ? "inactive" : "active"} />
              <SubmitButton
                icon={product.status === "active" ? ArchiveIcon : UnarchiveIcon}
                pendingLabel={product.status === "active" ? "Archiving…" : "Restoring…"}
                className={`${BTN_SECONDARY} min-h-[38px] px-3.5 text-[12px]`}
              >
                {product.status === "active" ? "Archive" : "Restore"}
              </SubmitButton>
            </form>
            {transactions.length === 0 && product.current_stock === 0 ? <DeleteProductButton productId={product.id} productName={product.name} listHref={`/dashboard/inventory${branchSuffix}`} className={`${BTN_ICON_DANGER} h-[38px] w-[38px]`} iconOnly /> : null}
          </div>
        ) : null}
      </div>

      <KpiBand
        heroFill="ink"
        hero={{
          label: "In stock",
          value: `${product.current_stock} ${product.current_stock === 1 ? "unit" : "units"}`,
          note: low
            ? `Below the reorder point of ${product.low_stock_threshold}`
            : `Reorder point ${product.low_stock_threshold}`,
        }}
        items={[
          {
            label: "Avg. cost",
            value: formatMinor(product.average_cost_minor, product.currency),
            note: "Recalculated on every purchase",
          },
          {
            label: "Sells for",
            value: formatMinor(product.selling_price_minor, product.currency),
            note: `${formatMinor(marginMinor, product.currency)} margin per unit`,
          },
          {
            label: "Shelf value",
            value: formatMinor(shelfValueMinor, product.currency),
            note: "At current selling price",
          },
        ]}
      />

      {canSell || isOwner ? (
        <div className={ACTION_ROW}>
          {canSell ? <SaleSheet product={product} className={`${BTN_PRIMARY} ${ACTION_BUTTON}`} /> : null}
          {isOwner ? (
            <PurchaseSheet
              product={product}
              className={`${BTN_SECONDARY} ${ACTION_BUTTON} border-ink hover:bg-ink hover:text-paper`}
            />
          ) : null}
          {isOwner ? <AdjustmentSheet product={product} className={`${BTN_SECONDARY} ${ACTION_BUTTON}`} /> : null}
        </div>
      ) : null}

      {product.description || meta.length > 0 ? (
        <div className="flex flex-col gap-2 border-[1.5px] border-line bg-paper p-4">
          {product.description ? (
            <p className="text-[12.5px] leading-relaxed text-mute">{product.description}</p>
          ) : null}
          {meta.length > 0 ? (
            <p className="text-[11.5px] text-mute2">{meta.join(" · ")}</p>
          ) : null}
        </div>
      ) : null}

      <section className="flex flex-col gap-3">
        <SectionHeading
          label="Stock history"
          note={`${transactions.length} movement${transactions.length === 1 ? "" : "s"}`}
        />
        <div className="border-[1.5px] border-line bg-paper">
          {transactions.length === 0 ? (
            <p className="px-4 py-10 text-center text-[12px] text-mute">No stock movements recorded yet.</p>
          ) : (
            transactions.map((t) => (
              <div key={t.id} className="flex items-center gap-3.5 border-b border-line px-4 py-4 md:gap-4 md:px-5">
                <span
                  className={`flex h-9 w-9 flex-shrink-0 items-center justify-center border-[1.5px] text-[10px] font-bold tabular-nums ${
                    t.quantity_change > 0 ? "border-[#0a8a6f]/35 text-[#0a8a6f]" : "border-accent/35 text-accent"
                  }`}
                >
                  {t.quantity_change > 0 ? "+" : ""}
                  {t.quantity_change}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[13px] font-bold">{TYPE_LABEL[t.transaction_type]}</span>
                  <span className="truncate text-[11px] text-mute">
                    {new Date(t.created_at).toLocaleString("en-IN", {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone,
                    })}
                    {t.reason ? ` · ${t.reason}` : ""}
                  </span>
                  {t.detail?.party ? <span className="truncate text-[11px] text-mute">{t.detail.party}</span> : null}
                  {t.detail?.unit_price_minor !== null && t.detail?.unit_price_minor !== undefined ? (
                    <span className="text-[11px] text-mute">{formatMinor(t.detail.unit_price_minor, product.currency)}/unit{t.detail.total_minor !== null ? ` · ${formatMinor(t.detail.total_minor, product.currency)} total` : ""}{t.detail.payment_method ? ` · ${t.detail.payment_method.replace("_", " ")}` : ""}</span>
                  ) : null}
                  {t.detail?.expiry_date ? <span className="text-[11px] text-mute">Batch expiry {t.detail.expiry_date}</span> : null}
                  {t.detail?.notes ? <span className="truncate text-[11px] text-mute">Notes: {t.detail.notes}</span> : null}
                  {receiptUrls[t.id] ? (
                    <a
                      href={receiptUrls[t.id]}
                      target="_blank"
                      rel="noreferrer"
                      className="w-fit text-[11px] font-bold text-accent underline-offset-2 hover:underline"
                    >
                      View receipt
                    </a>
                  ) : null}
                  <span className="text-[10.5px] text-mute2">Recorded by {t.actor_name ?? "a former staff member"}</span>
                </span>
                <span className="flex flex-shrink-0 flex-col items-end gap-1">
                  <span
                    className={`font-display text-[15px] leading-none tabular-nums ${
                      t.quantity_change > 0 ? "text-[#0a8a6f]" : "text-accent"
                    }`}
                  >
                    {t.quantity_change > 0 ? "+" : ""}
                    {t.quantity_change}
                  </span>
                  <span className="text-[11px] tabular-nums text-mute2">
                    {t.stock_before} → {t.stock_after}
                  </span>
                </span>
              </div>
            ))
          )}
          <p className="px-4 py-4 text-[11.5px] text-mute2 md:px-5">
            Sales, purchases and manual adjustments all land here.
          </p>
        </div>
      </section>
    </div>
  );
}

