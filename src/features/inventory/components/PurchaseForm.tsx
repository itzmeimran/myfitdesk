"use client";
import { prepareInventorySubmission } from "../submission";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { useToast } from "@/components/Toast";
import { Button } from "@/components/Button";
import { DatePicker } from "@/components/DatePicker";
import { Select } from "@/components/Select";


import { useActionState, useEffect, useRef, useState } from "react";
import { recordPurchase, type PurchaseFormState } from "../actions";
import { PurchaseIcon, UploadImageIcon } from "@/core/ui/icons";
import { AVATAR_MAX_SIZE_LABEL, ID_CARD_ACCEPT } from "@/core/storage/avatar-limits";
import { formatMinor, toMinorUnits } from "@/core/money/format";
import type { ProductRow } from "../queries";
import { Toggle } from "@/components/Toggle";

const initialState: PurchaseFormState = { error: null };
const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";
const labelClass = "flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute";
const METHODS = [["cash", "Cash"], ["upi", "UPI"], ["card", "Card"], ["bank_transfer", "Bank transfer"], ["cheque", "Cheque"]] as const;

export function PurchaseForm({ product, onSuccess }: { product: ProductRow; onSuccess?: () => void }) {
  const [state, formAction, pending] = useActionState(recordPurchase, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const today = todayIsoInTimeZone("Asia/Kolkata");
  const wasPending = useRef(false);
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState((product.purchase_price_minor / 100).toFixed(2));
  const [gstPercent, setGstPercent] = useState(product.gst_enabled && product.gst_percent !== null ? String(product.gst_percent) : "");
  const [recordExpense, setRecordExpense] = useState(true);
  const [receiptName, setReceiptName] = useState<string | null>(null);
  const qty = Number(quantity);
  const unitCostMinor = toMinorUnits(unitCost);
  const subtotalMinor = Number.isInteger(qty) && qty > 0 && unitCostMinor !== null ? qty * unitCostMinor : 0;
  const gst = Number(gstPercent);
  const gstMinor = Number.isFinite(gst) && gst > 0 ? Math.round((subtotalMinor * gst) / 100) : 0;

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      if (state.warning) toast.reminder(state.warning, { label: "Purchase history", href: `/dashboard/inventory/${product.id}?branch=${product.branch_id}` });
      else toast.success("Stock and purchase recorded.");
      formRef.current?.reset();
      setQuantity("");
      setUnitCost((product.purchase_price_minor / 100).toFixed(2));
      setGstPercent(product.gst_enabled && product.gst_percent !== null ? String(product.gst_percent) : "");
      setReceiptName(null);
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess, product, toast, state.warning]);

  return (
    <form ref={formRef} action={formAction} onSubmit={(event) => prepareInventorySubmission(event.currentTarget)} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="idempotencyKey" defaultValue="" />
      <p className="text-[11px] font-bold">{product.name}</p>
      <p className="text-[11px] text-mute">Currently {product.current_stock} units in stock · average cost {formatMinor(product.average_cost_minor, product.currency)}.</p>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className={labelClass}>Quantity received *<input name="quantity" type="number" inputMode="numeric" min="1" max="100000" required value={quantity} onChange={(e) => setQuantity(e.target.value)} className={`${fieldClass} normal-case tracking-normal`} /></label>
        <label className={labelClass}>Cost per unit *<span className="flex border-[1.5px] border-line bg-paper focus-within:border-ink"><span className="flex items-center border-r border-line px-3 text-[13px]">₹</span><input name="unitCostRupees" inputMode="decimal" required value={unitCost} onChange={(e) => setUnitCost(e.target.value)} className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none" /></span></label>
      </div>
      <label className={labelClass}>Supplier / Vendor<input name="supplier" placeholder="Optional supplier name" defaultValue={product.supplier ?? ""} className={`${fieldClass} normal-case tracking-normal`} /></label>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className={labelClass}>Purchase date *<DatePicker name="purchaseDate" defaultValue={today} max={today}
required
ariaLabel={"purchaseDate"}
size="field" /></label>
        <label className={labelClass}>Expiry date / batch expiry<DatePicker name="expiryDate"
ariaLabel={"expiryDate"}
size="field" /></label>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className={labelClass}>GST percentage<input name="gstPercent" type="number" inputMode="decimal" step="0.01" min="0" max="100" placeholder="Optional" value={gstPercent} onChange={(e) => setGstPercent(e.target.value)} className={`${fieldClass} normal-case tracking-normal`} /></label>
        <label className={labelClass}>Invoice / reference<input name="reference" placeholder="Optional bill number" className={`${fieldClass} normal-case tracking-normal`} /></label>
      </div>
      <label className="flex min-h-[54px] cursor-pointer items-center gap-3 border-[1.5px] border-dashed border-line px-3 py-2.5 text-[12px]">
        <UploadImageIcon size={18} className="text-mute2" aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col"><strong className="truncate">{receiptName ?? "Bill / receipt (optional)"}</strong><span className="text-[10.5px] text-mute">JPG, PNG, WebP or PDF · up to {AVATAR_MAX_SIZE_LABEL}</span></span>
        <input type="file" name="receipt" accept={ID_CARD_ACCEPT} className="hidden" onChange={(e) => setReceiptName(e.target.files?.[0]?.name ?? null)} />
      </label>
      <div className="border-[1.5px] border-line px-3 py-2">
        <Toggle name="recordExpense" checked={recordExpense} onChange={setRecordExpense} label={`Record ${formatMinor(subtotalMinor + gstMinor, product.currency)} as inventory purchase expense`} />
      </div>
      {recordExpense ? <label className={labelClass}>Payment method<Select name="paymentMethod"
defaultValue={String("cash")}
aria-label={"paymentMethod"}
options={[...(METHODS.map(([value, label]) => ({ value: String(value), label: String(label) })))]} /></label> : null}
      <label className={labelClass}>Notes<textarea name="notes" placeholder="Optional purchase notes" rows={2} className={`${fieldClass} resize-none normal-case tracking-normal`} /></label>
      <div className="flex flex-col gap-1 border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-[11.5px]">
        <div className="flex justify-between"><span>Quantity</span><strong>{Number.isInteger(qty) && qty > 0 ? qty : 0}</strong></div>
        <div className="flex justify-between"><span>Cost per unit</span><strong>{formatMinor(unitCostMinor ?? 0, product.currency)}</strong></div>
        <div className="flex justify-between"><span>Purchase value</span><strong>{formatMinor(subtotalMinor, product.currency)}</strong></div>
        {gstMinor > 0 ? <div className="flex justify-between"><span>GST</span><strong>{formatMinor(gstMinor, product.currency)}</strong></div> : null}
      </div>
      {state.error ? <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{state.error}</p> : null}
      <Button type="submit" variant="primary" fullWidth icon={PurchaseIcon} pending={pending} pendingLabel="Receiving stock…">Receive stock</Button>
    </form>
  );
}
