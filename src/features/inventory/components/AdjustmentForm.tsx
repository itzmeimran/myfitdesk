"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { recordAdjustment, type AdjustmentFormState } from "../actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AdjustmentIcon } from "@/core/ui/icons";
import type { ProductRow } from "../queries";

const initialState: AdjustmentFormState = { error: null };
const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

const TYPES: { value: "adjustment" | "damaged" | "expired" | "return"; label: string; sign: 1 | -1 }[] = [
  { value: "adjustment", label: "Correction", sign: 1 },
  { value: "damaged", label: "Damaged", sign: -1 },
  { value: "expired", label: "Expired", sign: -1 },
  { value: "return", label: "Return to stock", sign: 1 },
];

/** Owner-only manual stock correction — always requires a reason, never a
 * bare edit to the stock number. */
export function AdjustmentForm({ product, onSuccess }: { product: ProductRow; onSuccess?: () => void }) {
  const [state, formAction, pending] = useActionState(recordAdjustment, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [type, setType] = useState<(typeof TYPES)[number]>(TYPES[0]);
  const [magnitude, setMagnitude] = useState("");

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={product.id} />
      <input type="hidden" name="transactionType" value={type.value} />
      <input
        type="hidden"
        name="quantityChange"
        value={magnitude ? String(type.sign * Math.abs(Number(magnitude))) : ""}
      />
      <p className="text-[11px] text-mute">{product.current_stock} in stock right now.</p>

      <div className="grid grid-cols-2 gap-1.5">
        {TYPES.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setType(t)}
            className={`flex min-h-[42px] items-center justify-center px-2 text-[11px] font-bold ${
              type.value === t.value ? "border-[1.5px] border-ink bg-ink text-paper" : "border-[1.5px] border-line text-mute"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
        {type.sign === 1 ? "Quantity to add" : "Quantity to remove"}
        <input
          type="number"
          min="1"
          value={magnitude}
          onChange={(e) => setMagnitude(e.target.value)}
          required
          className={`${fieldClass} normal-case tracking-normal`}
        />
      </label>

      <textarea
        name="reason"
        placeholder="Reason (required) — e.g. physical count correction, broken in storage"
        rows={2}
        required
        className={`${fieldClass} resize-none`}
      />

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={AdjustmentIcon} pending={pending}>
          {pending ? "Saving…" : "Save adjustment"}
        </ButtonLabel>
      </button>
    </form>
  );
}
