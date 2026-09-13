import { formatMinor } from "@/core/money/format";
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
 * "Product Purchases" — everything this member has bought from Inventory
 * (inventory_sales.member_id, optional at the point of sale). Rendered as
 * responsive rows rather than a wide `<table>` so it doesn't need its own
 * horizontal scroll on a phone — the same "cards, not tables, on mobile"
 * pattern the rest of this app's Members/Payments lists already use.
 */
export function MemberPurchaseHistory({ purchases }: { purchases: MemberPurchaseRow[] }) {
  if (purchases.length === 0) return null;

  const currency = purchases[0].currency;
  const totalFinalMinor = purchases.reduce((sum, p) => sum + p.finalAmountMinor, 0);
  const totalDiscountMinor = purchases.reduce((sum, p) => sum + p.discountMinor, 0);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
          Product purchases
        </span>
        <span className="text-[11px] text-mute">
          {purchases.length} item{purchases.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="flex flex-col">
        {purchases.map((p) => (
          <div
            key={p.id}
            className="flex items-center justify-between gap-3 border-b border-line py-2.5 last:border-b-0"
          >
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-[12.5px] font-bold">
                {p.productName}
                {p.quantity > 1 ? <span className="font-normal text-mute"> × {p.quantity}</span> : null}
              </span>
              <span className="text-[10.5px] text-mute">
                {p.productCode} · {formatIsoDate(p.saleDate)}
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
          Total product purchases
          {totalDiscountMinor > 0 ? ` (${formatMinor(totalDiscountMinor, currency)} saved)` : ""}
        </span>
        <span className="text-[12.5px] font-bold">{formatMinor(totalFinalMinor, currency)}</span>
      </div>
    </div>
  );
}
