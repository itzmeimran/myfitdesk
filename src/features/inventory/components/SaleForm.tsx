"use client";

import { prepareInventorySubmission } from "../submission";
import { DatePicker } from "@/components/DatePicker";
import { useToast } from "@/components/Toast";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { Button } from "@/components/Button";
import { useActionState, useEffect, useRef, useState } from "react";
import { recordSale, type SaleFormState } from "../actions";
import { SaleIcon, CashIcon, CardIcon } from "@/core/ui/icons";
import { formatMinor, toMinorUnits } from "@/core/money/format";
import { MemberPicker } from "./MemberPicker";
import type { ProductRow } from "../queries";

const initialState: SaleFormState = { error: null };
const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";
const labelClass = "flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute";
const METHODS = [
  { value: "cash", label: "Cash" }, { value: "upi", label: "UPI" },
  { value: "card", label: "Card" }, { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
] as const;

export function SaleForm({ product, onSuccess }: { product: ProductRow; onSuccess?: () => void }) {
  const [state, formAction, pending] = useActionState(recordSale, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const today = todayIsoInTimeZone("Asia/Kolkata");
  const available = product.sellable_stock;
  const wasPending = useRef(false);
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("cash");
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">("amount");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState((product.selling_price_minor / 100).toFixed(2));
  const [discountValue, setDiscountValue] = useState("");
  const [gstPercent, setGstPercent] = useState(product.gst_enabled && product.gst_percent !== null ? String(product.gst_percent) : "");
  const qty = Number(quantity);
  const unitMinor = toMinorUnits(unitPrice) ?? 0;
  const subtotalMinor = Number.isInteger(qty) && qty > 0 ? qty * unitMinor : 0;
  const discountMinor = discountMode === "percent"
    ? Math.round(subtotalMinor * Math.max(0, Number(discountValue) || 0) / 100)
    : (toMinorUnits(discountValue || "0") ?? 0);
  const discountInvalid = discountMode === "percent" ? Number(discountValue) > 100 : discountMinor > subtotalMinor;
  const baseMinor = Math.max(0, subtotalMinor - discountMinor);
  const gstMinor = Math.round(baseMinor * Math.max(0, Number(gstPercent) || 0) / 100);
  const totalMinor = baseMinor + gstMinor;
  const stockInvalid = Number.isFinite(qty) && qty > available;
  const outOfStock = available <= 0 || product.status !== "active";

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      toast.success("Sale recorded.");
      formRef.current?.reset();
      setQuantity("1");
      setUnitPrice((product.selling_price_minor / 100).toFixed(2));
      setDiscountValue("");
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess, product.selling_price_minor, toast]);

  return (
    <form ref={formRef} action={formAction} onSubmit={(event) => prepareInventorySubmission(event.currentTarget)} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="paymentMethod" value={method} />
      <input type="hidden" name="discountMode" value={discountMode} />
      <input type="hidden" name="idempotencyKey" defaultValue="" />
      <p className="text-[11px] font-bold">{product.name}</p>
      <p className="text-[11px] text-mute">Sellable: {available} units. {product.expired_stock > 0 ? `${product.expired_stock} expired units are excluded.` : ""}</p>
      {outOfStock ? <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">No sellable stock is available. Restore an archived product or receive usable stock before selling.</p> : (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className={labelClass}>Quantity *<input name="quantity" type="number" inputMode="numeric" min="1" max={available} required value={quantity} onChange={(e) => setQuantity(e.target.value)} className={`${fieldClass} normal-case tracking-normal`} /></label>
            <label className={labelClass}>Unit selling price *<span className="flex border-[1.5px] border-line bg-paper focus-within:border-ink"><span className="flex items-center border-r border-line px-3 text-[13px]">₹</span><input name="unitPriceRupees" inputMode="decimal" required value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none" /></span></label>
          </div>
          {stockInvalid ? <p className="text-[11px] font-medium text-accent">Only {available} sellable units are currently available.</p> : null}
          <label className={labelClass}>Discount<div className="grid grid-cols-[auto_minmax(0,1fr)]"><span className="flex border-[1.5px] border-r-0 border-line"><button type="button" onClick={() => setDiscountMode("amount")} className={`min-h-[42px] px-3 ${discountMode === "amount" ? "bg-ink text-paper" : "bg-paper text-mute"}`}>₹</button><button type="button" onClick={() => setDiscountMode("percent")} className={`min-h-[42px] px-3 ${discountMode === "percent" ? "bg-ink text-paper" : "bg-paper text-mute"}`}>%</button></span><input name="discountValue" inputMode="decimal" placeholder={discountMode === "amount" ? "Amount" : "Percentage"} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} className={`${fieldClass} normal-case tracking-normal`} /></div></label>
          {discountInvalid ? <p className="text-[11px] font-medium text-accent">Discount can&apos;t be more than the subtotal.</p> : null}
          <label className={labelClass}>GST<input name="gstPercent" type="number" inputMode="decimal" min="0" max="100" step="0.01" placeholder="GST percentage (optional)" value={gstPercent} onChange={(e) => setGstPercent(e.target.value)} className={`${fieldClass} normal-case tracking-normal`} /></label>
          <MemberPicker branchId={product.branch_id} />
          <label className={labelClass}>Sale date<DatePicker name="saleDate" defaultValue={today} max={today} required size="field" ariaLabel="Sale date" /></label>
          <p className="text-[11px] text-mute">The sale date sets the reporting period. Stock is deducted from today’s available batches.</p>
          <div className="flex flex-col gap-1"><span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Payment method *</span><div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">{METHODS.map((m) => <button key={m.value} type="button" onClick={() => setMethod(m.value)} className={`flex min-h-[42px] items-center justify-center gap-1 border-[1.5px] px-1 text-[10px] font-bold uppercase ${method === m.value ? "border-ink bg-ink text-paper" : "border-line text-mute"}`}>{m.value === "cash" ? <CashIcon size={13} aria-hidden /> : null}{m.value === "card" ? <CardIcon size={13} aria-hidden /> : null}{m.label}</button>)}</div></div>
          <label className={labelClass}>Notes<textarea name="notes" placeholder="Optional sale notes" rows={2} className={`${fieldClass} resize-none normal-case tracking-normal`} /></label>
          <div className="flex flex-col gap-1 border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-[11.5px]">
            <div className="flex justify-between"><span>Subtotal</span><strong>{formatMinor(subtotalMinor, product.currency)}</strong></div>
            <div className="flex justify-between"><span>Discount</span><strong>-{formatMinor(Math.min(discountMinor, subtotalMinor), product.currency)}</strong></div>
            <div className="flex justify-between"><span>GST</span><strong>{formatMinor(gstMinor, product.currency)}</strong></div>
            <div className={`flex justify-between ${baseMinor - qty * product.average_cost_minor < 0 ? "text-accent" : "text-positive"}`}><span>Gross profit after discount</span><strong>{formatMinor(baseMinor - qty * product.average_cost_minor, product.currency)}</strong></div>
            <div className="mt-1 flex justify-between border-t border-line pt-1 font-bold"><span>Total</span><span>{formatMinor(totalMinor, product.currency)}</span></div>
          </div>
        </>
      )}
      {state.error ? <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{state.error}</p> : null}
      <Button type="submit" variant="primary" fullWidth icon={SaleIcon} disabled={outOfStock || stockInvalid || discountInvalid} pending={pending} pendingLabel="Recording sale…">Record sale</Button>
    </form>
  );
}
