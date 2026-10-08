import { formatMinor } from "@/core/money/format";
import { productCategoryLabel } from "@/features/inventory/categories";
import { InventoryIcon } from "@/core/ui/icons";
import { SectionHeading } from "@/components/SectionHeading";
import type { MemberPurchaseRow } from "@/features/inventory/queries";

function formatIsoDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * "Product purchases" — everything this member has bought from Inventory
 * (inventory_sales.member_id, optional at the point of sale). Always
 * rendered, with its own empty state, rather than returning null at zero
 * rows — a section that silently disappears when there's nothing in it
 * reads as missing, not empty, which is exactly what prompted this pass.
 *
 * Deliberately styled as a sibling of the "Payment history" block right
 * above it on this page — same outer border, same SectionHeading-with-count
 * pattern — since both are "money this member has actually handed over,"
 * just through two different registers (membership vs. retail). The product
 * thumbnail reuses the exact treatment the Inventory list already uses
 * (44px, bg-sand, border-line, object-cover): it's the one piece of new
 * visual richness here, and it earns its place by making a row recognizable
 * at a glance rather than decorating it.
 */
export function MemberPurchaseHistory({
  purchases,
  imageUrls = {},
}: {
  purchases: MemberPurchaseRow[];
  /** productId → resolved display URL (getProductImageUrls) — a plain
   * object, not a Map, so this stays a trivial prop from a Server
   * Component. Missing/empty for a product with no photo. */
  imageUrls?: Record<string, string>;
}) {
  const currency = purchases[0]?.currency ?? "INR";
  const totalFinalMinor = purchases.reduce((sum, p) => sum + p.finalAmountMinor, 0);
  const totalDiscountMinor = purchases.reduce((sum, p) => sum + p.discountMinor, 0);

  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading
        label="Product purchases"
        note={purchases.length > 0 ? `${purchases.length} item${purchases.length === 1 ? "" : "s"}` : undefined}
      />

      {purchases.length === 0 ? (
        <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12px] text-mute">
          No product purchases yet.
        </p>
      ) : (
        <div className="border-[1.5px] border-line p-3.5">
          <div className="flex flex-col">
            {purchases.map((p) => (
              <div
                key={p.id}
                className="flex items-center gap-3 border-b border-line py-2.5 last:border-b-0"
              >
                <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-line bg-sand">
                  {imageUrls[p.productId] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a short-lived presigned R2 URL, not something next/image should cache
                    <img
                      src={imageUrls[p.productId]}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <InventoryIcon size={17} className="text-mute2" aria-hidden />
                  )}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[12.5px] font-bold">
                    {p.productName}
                    {p.quantity > 1 ? <span className="font-normal text-mute"> × {p.quantity}</span> : null}
                  </span>
                  <span className="truncate text-[10.5px] text-mute">
                    {p.category ? `${productCategoryLabel(p.category)} · ` : ""}
                    {formatIsoDate(p.saleDate)}
                    {p.returnedQuantity > 0 ? ` · ${p.returnedQuantity} returned, ${formatMinor(p.refundedMinor, p.currency)} refunded` : ""}
                    {p.discountMinor > 0 ? ` · ${formatMinor(p.discountMinor, p.currency)} off` : ""}
                  </span>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-0.5">
                  <span className="text-[13px] font-bold">{formatMinor(p.finalAmountMinor, p.currency)}</span>
                  {p.discountMinor > 0 ? (
                    <span className="text-[10px] text-mute line-through">
                      {formatMinor(p.baseAmountMinor, p.currency)}
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-line pt-2.5">
            <span className="text-[11.5px] text-mute">
              Net product purchases after refunds
              {totalDiscountMinor > 0 ? ` (${formatMinor(totalDiscountMinor, currency)} saved)` : ""}
            </span>
            <span className="text-[12.5px] font-bold">{formatMinor(totalFinalMinor, currency)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
