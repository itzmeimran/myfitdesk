"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { recordSale, type SaleFormState } from "../actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaleIcon, CashIcon, CardIcon } from "@/core/ui/icons";
import { MemberPicker } from "./MemberPicker";
import type { ProductRow } from "../queries";

const initialState: SaleFormState = { error: null };
const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

const METHODS: { value: "cash" | "upi" | "card" | "bank_transfer" | "cheque"; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
];

export function SaleForm({ product, onSuccess }: { product: ProductRow; onSuccess?: () => void }) {
  const [state, formAction, pending] = useActionState(recordSale, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("cash");

  // Live, read-only discount % — computed from quantity/selling-price/
  // discount as they're typed, never entered directly (per the requirement:
  // the owner enters ₹, the % is derived, not the other way round).
  const [quantity, setQuantity] = useState("1");
  const [unitPriceRupees, setUnitPriceRupees] = useState((product.selling_price_minor / 100).toFixed(2));
  const [discountRupees, setDiscountRupees] = useState("");
  const qty = Math.max(0, Number(quantity) || 0);
  const unitPrice = Math.max(0, Number(unitPriceRupees) || 0);
  const discount = Math.max(0, Number(discountRupees) || 0);
  const grossTotal = qty * unitPrice;
  const discountPercent = grossTotal > 0 ? Math.min(100, (discount / grossTotal) * 100) : 0;
  const finalTotal = Math.max(0, grossTotal - discount);
  const discountExceedsPrice = grossTotal > 0 && discount > grossTotal;

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      setQuantity("1");
      setUnitPriceRupees((product.selling_price_minor / 100).toFixed(2));
      setDiscountRupees("");
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess, product.selling_price_minor]);

  const outOfStock = product.current_stock <= 0;

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="paymentMethod" value={method} />
      <p className="text-[11px] text-mute">{product.current_stock} in stock right now.</p>

      {outOfStock ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          This product is out of stock. Record a purchase before selling more.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              name="quantity"
              type="number"
              min="1"
              max={product.current_stock}
              placeholder="Quantity *"
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className={fieldClass}
            />
            <input
              name="unitPriceRupees"
              placeholder="Selling price (₹) *"
              required
              value={unitPriceRupees}
              onChange={(e) => setUnitPriceRupees(e.target.value)}
              className={fieldClass}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              name="discountRupees"
              placeholder="Discount (₹, optional)"
              value={discountRupees}
              onChange={(e) => setDiscountRupees(e.target.value)}
              aria-invalid={discountExceedsPrice}
              className={discountExceedsPrice ? `${fieldClass} border-accent` : fieldClass}
            />
            <input
              name="gstPercent"
              type="number"
              step="0.01"
              min="0"
              max="100"
              placeholder="GST % (optional)"
              defaultValue={product.gst_enabled && product.gst_percent !== null ? String(product.gst_percent) : ""}
              className={fieldClass}
            />
          </div>

          {discount > 0 || grossTotal > 0 ? (
            <div className="flex flex-col gap-1 border-[1.5px] border-line bg-sand/40 px-3 py-2 text-[11.5px]">
              <div className="flex items-center justify-between text-mute">
                <span>Discount %</span>
                <span className="font-bold text-ink">{discountPercent.toFixed(1)}%</span>
              </div>
              <div className="flex items-center justify-between text-mute">
                <span>Final amount</span>
                <span className="font-bold text-ink">₹{finalTotal.toFixed(2)}</span>
              </div>
            </div>
          ) : null}
          {discountExceedsPrice ? (
            <p className="text-[11px] font-medium text-accent">
              Discount can&apos;t be more than the selling price.
            </p>
          ) : null}

          <MemberPicker />

          <div className="grid grid-cols-5 gap-1.5">
            {METHODS.map((m) => (
              <button
                key={m.value}
                type="button"
                onClick={() => setMethod(m.value)}
                className={`flex min-h-[42px] items-center justify-center gap-1 border-[1.5px] px-1 text-[10px] font-bold uppercase ${
                  method === m.value ? "border-ink bg-ink text-paper" : "border-line text-mute"
                }`}
              >
                {m.value === "cash" ? <CashIcon size={13} aria-hidden /> : null}
                {m.value === "card" ? <CardIcon size={13} aria-hidden /> : null}
                {m.label}
              </button>
            ))}
          </div>

          <textarea name="notes" placeholder="Notes (optional)" rows={2} className={`${fieldClass} resize-none`} />
        </>
      )}

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending || outOfStock || discountExceedsPrice}
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={SaleIcon} pending={pending}>
          {pending ? "Recording…" : "Record sale"}
        </ButtonLabel>
      </button>
    </form>
  );
}
