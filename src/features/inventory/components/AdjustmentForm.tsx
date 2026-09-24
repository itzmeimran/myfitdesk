"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { recordAdjustment, type AdjustmentFormState } from "../actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AdjustmentIcon } from "@/core/ui/icons";
import type { ProductRow } from "../queries";

const initialState: AdjustmentFormState = { error: null };
const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";
const labelClass = "flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute";
const TYPES = [
  { value: "adjustment", label: "Correction", input: "Actual stock count" },
  { value: "damaged", label: "Damaged", input: "Quantity damaged" },
  { value: "expired", label: "Expired", input: "Quantity expired" },
  { value: "return", label: "Return to stock", input: "Quantity returned" },
] as const;

export function AdjustmentForm({ product, onSuccess }: { product: ProductRow; onSuccess?: () => void }) {
  const [state, formAction, pending] = useActionState(recordAdjustment, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const reactId = useId();
  const [submission, setSubmission] = useState(0);
  const [type, setType] = useState<(typeof TYPES)[number]>(TYPES[0]);
  const [value, setValue] = useState("");
  const entered = value === "" ? Number.NaN : Number(value);
  const adjustment = !Number.isInteger(entered) ? 0 : type.value === "adjustment"
    ? entered - product.current_stock
    : type.value === "return" ? Math.abs(entered) : -Math.abs(entered);
  const newStock = product.current_stock + adjustment;

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      setValue("");
      setSubmission((current) => current + 1);
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="transactionType" value={type.value} />
      <input type="hidden" name="idempotencyKey" value={`adjustment:${product.id}:${reactId}:${submission}`} />
      <p className="text-[11px] text-mute">Current stock: {product.current_stock} units.</p>
      <div className="grid grid-cols-2 gap-1.5">{TYPES.map((item) => <button key={item.value} type="button" onClick={() => { setType(item); setValue(""); }} className={`flex min-h-[42px] items-center justify-center px-2 text-[11px] font-bold ${type.value === item.value ? "border-[1.5px] border-ink bg-ink text-paper" : "border-[1.5px] border-line text-mute"}`}>{item.label}</button>)}</div>
      <label className={labelClass}>{type.input}<input name={type.value === "adjustment" ? "actualStock" : "quantity"} type="number" inputMode="numeric" min="0" max="100000" value={value} onChange={(e) => setValue(e.target.value)} required className={`${fieldClass} normal-case tracking-normal`} /></label>
      {type.value === "adjustment" ? <label className={labelClass}>Reason *<input name="reason" placeholder="e.g. Physical stock count correction" required className={`${fieldClass} normal-case tracking-normal`} /></label> : null}
      <label className={labelClass}>Notes<textarea name="notes" placeholder="Optional details" rows={2} className={`${fieldClass} resize-none normal-case tracking-normal`} /></label>
      <div className="grid grid-cols-3 gap-2 border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-center text-[11.5px]"><span className="flex flex-col"><small className="text-mute">Current stock</small><strong>{product.current_stock}</strong></span><span className="flex flex-col"><small className="text-mute">Adjustment</small><strong className={adjustment < 0 ? "text-accent" : adjustment > 0 ? "text-[#0a8a6f]" : ""}>{adjustment > 0 ? "+" : ""}{adjustment}</strong></span><span className="flex flex-col"><small className="text-mute">New stock</small><strong>{Math.max(0, newStock)}</strong></span></div>
      {newStock < 0 ? <p className="text-[11px] font-medium text-accent">Only {product.current_stock} units are currently available.</p> : null}
      {state.error ? <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{state.error}</p> : null}
      <button type="submit" disabled={pending || newStock < 0 || adjustment === 0} className="flex min-h-[46px] items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"><ButtonLabel icon={AdjustmentIcon} pending={pending}>{pending ? "Saving adjustment…" : "Save adjustment"}</ButtonLabel></button>
    </form>
  );
}
