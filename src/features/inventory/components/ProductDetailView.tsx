"use client";

import Link from "next/link";
import type { ProductRow, TransactionRow } from "../queries";
import { PurchaseSheet } from "./PurchaseSheet";
import { SaleSheet } from "./SaleSheet";
import { AdjustmentSheet } from "./AdjustmentSheet";
import { EditProductSheet } from "./EditProductSheet";
import { DeleteProductButton } from "./DeleteProductButton";
import { productCategoryLabel } from "../categories";
import { setProductStatus } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { formatMinor } from "@/core/money/format";
import { statusPillClass } from "@/core/ui/status-style";
import { ArchiveIcon, UnarchiveIcon, BackIcon, InventoryIcon } from "@/core/ui/icons";

const TYPE_LABEL: Record<TransactionRow["transaction_type"], string> = {
  purchase: "Purchase",
  sale: "Sale",
  adjustment: "Correction",
  damaged: "Damaged",
  expired: "Expired",
  return: "Return",
};

export function ProductDetailView({
  product,
  imageUrl,
  transactions,
  isOwner,
  canSell,
  branchSuffix,
}: {
  product: ProductRow;
  imageUrl: string | null;
  transactions: TransactionRow[];
  isOwner: boolean;
  canSell: boolean;
  branchSuffix: string;
}) {
  return (
    <div className="flex flex-col gap-5">
      <Link href={`/dashboard/inventory${branchSuffix}`} className="flex items-center gap-1.5 text-[11px] font-bold text-mute">
        <BackIcon size={13} aria-hidden /> All products
      </Link>

      <div className="flex flex-col gap-2 border-[1.5px] border-line p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-20 w-20 flex-shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-line bg-sand">
              {imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- presigned R2 URLs expire; next/image would cache them
                <img src={imageUrl} alt={product.name} className="h-full w-full object-cover" />
              ) : (
                <InventoryIcon size={24} aria-hidden className="text-mute" />
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-display text-[19px] tracking-[-0.02em]">{product.name}</span>
              <span className="text-[11px] text-mute">
                {productCategoryLabel(product.category)}
                {product.sku ? ` · ${product.sku}` : ""}
              </span>
            </div>
          </div>
          <span className={`flex-shrink-0 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(product.status)}`}>
            {product.status}
          </span>
        </div>
        {product.description ? <p className="text-[12.5px] text-mute">{product.description}</p> : null}
        <div className="mt-1 grid grid-cols-3 gap-2.5">
          <Stat label="In stock" value={String(product.current_stock)} />
          <Stat label="Avg. cost" value={formatMinor(product.average_cost_minor, product.currency)} />
          <Stat label="Sells for" value={formatMinor(product.selling_price_minor, product.currency)} />
        </div>
        {product.supplier ? <p className="text-[11px] text-mute">Supplier: {product.supplier}</p> : null}
        {product.expiry_date ? <p className="text-[11px] text-mute">Expires {product.expiry_date}</p> : null}
        {product.gst_enabled ? <p className="text-[11px] text-mute">GST {product.gst_percent}%</p> : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {isOwner ? <PurchaseSheet product={product} /> : null}
        {canSell ? <SaleSheet product={product} /> : null}
        {isOwner ? <AdjustmentSheet product={product} /> : null}
      </div>

      {isOwner ? (
        <div className="flex flex-wrap items-center gap-2">
          <EditProductSheet product={product} imageUrl={imageUrl} />
          <form action={setProductStatus}>
            <input type="hidden" name="productId" value={product.id} />
            <input type="hidden" name="status" value={product.status === "active" ? "inactive" : "active"} />
            <SubmitButton
              icon={product.status === "active" ? ArchiveIcon : UnarchiveIcon}
              pendingLabel={product.status === "active" ? "Deactivating…" : "Activating…"}
              className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent"
            >
              {product.status === "active" ? "Mark inactive" : "Mark active"}
            </SubmitButton>
          </form>
          <DeleteProductButton
            productId={product.id}
            productName={product.name}
            currentStock={product.current_stock}
            listHref={`/dashboard/inventory${branchSuffix}`}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Stock history</span>
        {transactions.length === 0 ? (
          <p className="border-[1.5px] border-line px-4 py-8 text-center text-[12px] text-mute">
            No stock movements recorded yet.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {transactions.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 border-[1.5px] border-line p-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[12px] font-bold">{TYPE_LABEL[t.transaction_type]}</span>
                  <span className="truncate text-[10.5px] text-mute">
                    {new Date(t.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    {t.reason ? ` · ${t.reason}` : ""}
                  </span>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-0.5">
                  <span className={`font-display text-[15px] ${t.quantity_change > 0 ? "text-ink" : "text-accent"}`}>
                    {t.quantity_change > 0 ? "+" : ""}
                    {t.quantity_change}
                  </span>
                  <span className="text-[10px] text-mute">{t.stock_before} → {t.stock_after}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">{label}</span>
      <span className="font-display text-[16px]">{value}</span>
    </div>
  );
}
