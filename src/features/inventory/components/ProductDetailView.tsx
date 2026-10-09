"use client";

import Link from "next/link";
import type { ProductRow, StockMovementRow, PurchaseRow, ReturnRow } from "../queries";
import { MembersPager } from "@/features/members/components/MembersPager";
import { Select } from "@/components/Select";
import { useSearchParams, usePathname } from "next/navigation";
import { useNavigationPending } from "@/components/NavigationPending";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { StockHistoryList, MOVEMENT_LABEL } from "./StockHistoryList";
import { PurchaseSheet } from "./PurchaseSheet";
import { SellButton } from "./SellButton";
import { AdjustmentSheet } from "./AdjustmentSheet";
import { EditProductSheet } from "./EditProductSheet";
import { DeleteProductButton } from "./DeleteProductButton";
import { productCategoryLabel } from "../categories";
import { setProductStatus } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SectionHeading } from "@/components/SectionHeading";
import { KpiBand } from "@/components/KpiBand";
import { formatMinor } from "@/core/money/format";
import {
  ArchiveIcon,
  UnarchiveIcon,
  BackIcon,
  InventoryIcon,
} from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/** The three big buttons under the KPI band share one track, so each is the
 * same width and they wrap as whole buttons rather than stretching. */
const ACTION_ROW = "grid grid-cols-1 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(190px,1fr))]";

export function ProductDetailView({
  product,
  imageUrl,
  transactions,
  receiptUrls,
  isOwner,
  canSell,
  timeZone,
  batches, historyTotal, page, pageSize, listHref, refunds, refundPage, refundPageSize,
}: {
  product: ProductRow;
  imageUrl: string | null;
  transactions: StockMovementRow[];
  receiptUrls: Record<string, string>;
  isOwner: boolean;
  canSell: boolean;
  branchSuffix: string;
  timeZone: string;
  batches: PurchaseRow[];
  historyTotal: number;
  refundPage: number;
  refundPageSize: number;
  page: number;
  pageSize: number;
  listHref: string;
  refunds: { rows: ReturnRow[]; total: number };
}) {
  const search = useSearchParams();
  const pathname = usePathname();
  const { navigate } = useNavigationPending();
  const today = todayIsoInTimeZone("Asia/Kolkata");
  const low = product.current_stock <= product.low_stock_threshold;
  const marginMinor = product.selling_price_minor - product.average_cost_minor;
  const shelfValueMinor = product.selling_price_minor * product.current_stock;
  // Real stored fields the design's header has no slot for — shown quietly
  // rather than dropped, since a gym that recorded a supplier or an expiry
  // date still needs to see it.
  const meta = [
    product.supplier ? `Supplier ${product.supplier}` : null,
    product.next_batch_expiry ? `Next usable batch expiry ${product.next_batch_expiry}` : null,
    product.gst_enabled ? `GST ${product.gst_percent}%` : null,
  ].filter((x): x is string => x !== null);

  return (
    <div className="flex flex-col gap-6 md:gap-7">
      <Link
        href={listHref}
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
                  product.status === "active" ? "bg-positive/12 text-positive" : "bg-sand text-mute"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    product.status === "active" ? "bg-positive" : "bg-mute2"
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
            <EditProductSheet product={product} imageUrl={imageUrl} variant="secondary" />
            <form action={setProductStatus}>
              <input type="hidden" name="productId" value={product.id} />
              <input type="hidden" name="status" value={product.status === "active" ? "inactive" : "active"} />
              <SubmitButton
                variant="secondary"
                icon={product.status === "active" ? ArchiveIcon : UnarchiveIcon}
                pendingLabel={product.status === "active" ? "Archiving…" : "Restoring…"}
              >
                {product.status === "active" ? "Archive" : "Restore"}
              </SubmitButton>
            </form>
            {historyTotal === 0 && product.current_stock === 0 ? <DeleteProductButton productId={product.id} productName={product.name} listHref={listHref} iconOnly /> : null}
          </div>
        ) : null}
      </div>

      <KpiBand
        heroFill="ink"
        hero={{
          label: "On hand",
          value: `${product.current_stock} ${product.current_stock === 1 ? "unit" : "units"}`,
          note: low
            ? `Below the reorder point of ${product.low_stock_threshold}`
            : `Reorder point ${product.low_stock_threshold}`,
        }}
        items={[
          {
            label: "Avg. cost",
            value: formatMinor(product.average_cost_minor, product.currency),
            note: "Moving average cost of remaining stock",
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

      {product.batch_stock_mismatch ? <p role="status" className="border-[1.5px] border-accent p-3 text-[12px] text-accent">Batch quantities exceed the recorded stock count. Reconcile the physical count before recording further stock changes.</p> : null}
      {product.status === "inactive" ? <p className="border-[1.5px] border-line bg-sand/40 p-3 text-[12px] text-mute">Archived products cannot be sold. Their remaining stock stays in inventory valuation. Restore this product to sell it.</p> : null}
      {product.expired_stock > 0 ? <p role="status" className="border-[1.5px] border-accent bg-accent/8 p-3 text-[12px] text-accent">{product.expired_stock} expired units are excluded from sales. {product.sellable_stock} units are sellable. Write off expired stock using Adjust and choose the affected batch.</p> : null}
      {canSell || isOwner ? (
        <div className={ACTION_ROW}>
          {canSell ? <SellButton product={product} variant="primary" fullWidth /> : null}
          {isOwner ? <PurchaseSheet product={product} variant="secondary" fullWidth /> : null}
          {isOwner ? <AdjustmentSheet product={product} batches={batches} variant="secondary" fullWidth /> : null}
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
        <SectionHeading label="Remaining batches" note="Sales use the earliest non-expired batch first" />
        <div className="grid gap-2 sm:grid-cols-2">
          {batches.map((batch) => <div key={batch.id} className="border-[1.5px] border-line bg-paper p-3 text-[12px]">
            <p className="font-bold">{batch.remaining_quantity} units · {batch.expiry_date ? `Expiry ${batch.expiry_date}` : "Expiry not recorded"}</p>
            {batch.expiry_date && batch.expiry_date < today ? <p className="font-bold text-accent">Expired · excluded from sales</p> : null}
            <p className="mt-1 text-mute">Received {batch.purchase_date} · {formatMinor(batch.unit_cost_minor, product.currency)} cost / unit</p>
            {batch.supplier || batch.reference ? <p className="text-mute">{[batch.supplier, batch.reference].filter(Boolean).join(" · ")}</p> : null}
          </div>)}
          {product.unbatched_stock > 0 ? <div className="border-[1.5px] border-line bg-paper p-3 text-[12px]"><p className="font-bold">{product.unbatched_stock} unbatched units</p><p className="text-mute">Count corrections and legacy stock. {product.expiry_date ? `Recorded expiry ${product.expiry_date}.` : "Expiry not recorded."}</p></div> : null}
          {batches.length === 0 && product.current_stock === 0 ? <p className="text-[12px] text-mute">No stock remaining.</p> : null}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <SectionHeading
          label="Stock history"
          note={`${historyTotal} movement${historyTotal === 1 ? "" : "s"}`}
        />
        <Select aria-label="Filter stock history" value={search.get("historyType") ?? "all"} onChange={(value) => { const params = new URLSearchParams(search.toString()); params.set("historyType", value); params.set("page", "1"); navigate(`${pathname}?${params}`); }} options={[{ value: "all", label: "All movements" }, ...Object.entries(MOVEMENT_LABEL).map(([value, label]) => ({ value, label }))]} />
        <StockHistoryList transactions={transactions} receiptUrls={receiptUrls} isOwner={isOwner} currency={product.currency} timeZone={timeZone} />
        <p className="text-[11.5px] text-mute2">
          Stock changes appear here. Refunds without restocking appear in Return and refund history below.
        </p>
        <MembersPager total={historyTotal} page={page} pageSize={pageSize} pageSizes={[25, 50, 100]} unit="movements" alwaysShow />
      </section>
      <section className="flex flex-col gap-3">
        <SectionHeading label="Return and refund history" note={`${refunds.total} returns`} />
        {refunds.rows.map((refund) => <div key={refund.id} className="border-[1.5px] border-line p-3 text-[12px]"><p className="font-bold">{refund.return_date} · {refund.quantity} units · {formatMinor(refund.refund_amount_minor, refund.currency)} refunded</p><p className="text-mute">{refund.restock ? "Returned to original batches" : "Not returned to stock"} · {refund.payment_method.replace("_", " ")}</p><p className="break-words text-mute">{refund.reason}</p></div>)}
        {!refunds.total ? <p className="text-[12px] text-mute">No returns recorded.</p> : null}
        <MembersPager total={refunds.total} page={refundPage} pageSize={refundPageSize} pageParam="refundPage" pageSizeParam="refundPageSize" pageSizes={[25, 50, 100]} unit="returns" alwaysShow />
      </section>
    </div>
  );
}

