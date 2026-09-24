import { formatMinor } from "@/core/money/format";

/**
 * "Overall value" — what this member has actually generated, from real
 * recorded transactions rather than the current subscription's price alone.
 * Membership revenue is the sum of this member's own `succeeded` payments
 * (`payments` table — product sales never write a row there, so this figure
 * was already product-purchase-free with no extra filtering needed);
 * product purchases is the sum of `inventory_sales.final_amount_minor`
 * linked to this member. Both are real, already-recorded totals — nothing
 * here is estimated or derived from the current plan's price.
 */
export function MemberValueSummary({
  membershipRevenueMinor,
  productPurchasesMinor,
  currency,
}: {
  membershipRevenueMinor: number;
  productPurchasesMinor: number;
  currency: string;
}) {
  const totalMinor = membershipRevenueMinor + productPurchasesMinor;

  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-mute">Membership revenue</span>
        <span className="text-[12px] font-bold">{formatMinor(membershipRevenueMinor, currency)}</span>
      </div>
      {productPurchasesMinor > 0 ? (
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-mute">Product purchases</span>
          <span className="text-[12px] font-bold">{formatMinor(productPurchasesMinor, currency)}</span>
        </div>
      ) : null}
      <div className="flex items-center justify-between border-t border-line pt-1.5">
        <span className="text-[11.5px] font-bold text-mute">Lifetime value</span>
        <span className="text-[13px] font-bold">{formatMinor(totalMinor, currency)}</span>
      </div>
    </div>
  );
}
