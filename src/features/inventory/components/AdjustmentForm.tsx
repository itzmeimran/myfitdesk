"use client";

import { prepareInventorySubmission } from "../submission";
import { Button } from "@/components/Button";
import { useActionState, useEffect, useRef, useState } from "react";
import { recordAdjustment, type AdjustmentFormState } from "../actions";
import { Select } from "@/components/Select";
import { useToast } from "@/components/Toast";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { AdjustmentIcon } from "@/core/ui/icons";
import type { ProductRow, PurchaseRow } from "../queries";

const initialState: AdjustmentFormState = { error: null };
const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";
const labelClass = "flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute";
const TYPES = [
  { value: "adjustment", label: "Correction", input: "Actual stock count" },
  { value: "damaged", label: "Damaged", input: "Quantity damaged" },
  { value: "expired", label: "Expired", input: "Quantity expired" },
] as const;

export function AdjustmentForm({ product, batches, onSuccess }: { product: ProductRow; batches: PurchaseRow[]; onSuccess?: () => void }) {
  const [state, formAction, pending] = useActionState(recordAdjustment, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [type, setType] = useState<(typeof TYPES)[number]>(TYPES[0]);
  const [value, setValue] = useState("");
  const [batchId, setBatchId] = useState("");
  const toast = useToast();
  const today = todayIsoInTimeZone("Asia/Kolkata");
  const choices = batches.filter((batch) => type.value !== "expired" || (batch.expiry_date && batch.expiry_date < today));
  const unbatchedEligible = type.value !== "expired" || (product.expiry_date && product.expiry_date < today);
  const available = batchId === "00000000-0000-0000-0000-000000000000" ? product.unbatched_stock : choices.find((batch) => batch.id === batchId)?.remaining_quantity ?? 0;
  const entered = value === "" ? Number.NaN : Number(value);
  const adjustment = !Number.isInteger(entered) ? 0 : type.value === "adjustment"
    ? entered - product.current_stock
    : -Math.abs(entered);
  const newStock = product.current_stock + adjustment;

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      toast.success("Stock adjustment saved.");
      formRef.current?.reset();
      setValue("");
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess, toast]);

  return (
    <form ref={formRef} action={formAction} onSubmit={(event) => prepareInventorySubmission(event.currentTarget)} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="transactionType" value={type.value} />
      <input type="hidden" name="idempotencyKey" defaultValue="" />
      <p className="text-[11px] text-mute">Current stock: {product.current_stock} units.</p>
      <div className="grid grid-cols-2 gap-1.5">{TYPES.map((item) => <button key={item.value} type="button" onClick={() => { setType(item); setValue(""); setBatchId(""); }} className={`flex min-h-[42px] items-center justify-center px-2 text-[11px] font-bold ${type.value === item.value ? "border-[1.5px] border-ink bg-ink text-paper" : "border-[1.5px] border-line text-mute"}`}>{item.label}</button>)}</div>
      {type.value !== "adjustment" ? <label className={labelClass}>Affected batch *<Select required requiredMessage="Choose the affected batch." name="batchId" value={batchId} onChange={setBatchId} aria-label="Affected stock batch" placeholder="Choose a batch" options={[...choices.map((batch) => ({ value: batch.id, label: `${batch.remaining_quantity} units · ${batch.expiry_date ? `expiry ${batch.expiry_date}` : "no expiry"} · received ${batch.purchase_date}` })), ...(product.unbatched_stock > 0 && unbatchedEligible ? [{ value: "00000000-0000-0000-0000-000000000000", label: `${product.unbatched_stock} unbatched units` }] : [])]} /></label> : <p className="text-[11px] text-mute">Enter the total physical count, including expired stock. Use Damaged or Expired to remove a specific batch. Record customer returns from the original sale below.</p>}
      <label className={labelClass}>{type.input}<input name={type.value === "adjustment" ? "actualStock" : "quantity"} type="number" inputMode="numeric" min={type.value === "adjustment" ? 0 : 1} max={type.value === "adjustment" ? 100000 : available} value={value} onChange={(e) => setValue(e.target.value)} required className={`${fieldClass} normal-case tracking-normal`} /></label>
      <label className={labelClass}>Reason *<input name="reason" placeholder="e.g. Physical stock count correction" required maxLength={400} className={`${fieldClass} normal-case tracking-normal`} /></label>
      <label className={labelClass}>Notes<textarea name="notes" placeholder="Optional details" rows={2} className={`${fieldClass} resize-none normal-case tracking-normal`} /></label>
      <div className="grid grid-cols-3 gap-2 border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-center text-[11.5px]"><span className="flex flex-col"><small className="text-mute">Current stock</small><strong>{product.current_stock}</strong></span><span className="flex flex-col"><small className="text-mute">Adjustment</small><strong className={adjustment < 0 ? "text-accent" : adjustment > 0 ? "text-positive" : ""}>{adjustment > 0 ? "+" : ""}{adjustment}</strong></span><span className="flex flex-col"><small className="text-mute">New stock</small><strong>{Math.max(0, newStock)}</strong></span></div>
      {newStock < 0 ? <p className="text-[11px] font-medium text-accent">Only {product.current_stock} units are currently available.</p> : null}
      {state.error ? <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{state.error}</p> : null}
      <Button type="submit" variant="primary" fullWidth icon={AdjustmentIcon} disabled={newStock < 0 || adjustment === 0 || !Number.isInteger(entered) || (type.value !== "adjustment" && (!batchId || entered > available))} pending={pending} pendingLabel="Saving adjustment…">Save adjustment</Button>
    </form>
  );
}
