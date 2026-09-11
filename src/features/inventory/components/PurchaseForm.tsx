"use client";

import { useActionState, useEffect, useRef } from "react";
import { recordPurchase, type PurchaseFormState } from "../actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { PurchaseIcon } from "@/core/ui/icons";
import type { ProductRow } from "../queries";

const initialState: PurchaseFormState = { error: null };
const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

export function PurchaseForm({ product, onSuccess }: { product: ProductRow; onSuccess?: () => void }) {
  const [state, formAction, pending] = useActionState(recordPurchase, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);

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
      <p className="text-[11px] text-mute">
        Currently {product.current_stock} in stock, avg. cost {(product.average_cost_minor / 100).toFixed(2)}.
      </p>
      <div className="grid grid-cols-2 gap-2.5">
        <input name="quantity" type="number" min="1" placeholder="Quantity *" required className={fieldClass} />
        <input
          name="unitCostRupees"
          placeholder="Unit cost (₹) *"
          defaultValue={(product.purchase_price_minor / 100).toFixed(2)}
          required
          className={fieldClass}
        />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <input name="gstPercent" type="number" step="0.01" min="0" max="100" placeholder="GST % (optional)" className={fieldClass} />
        <input name="purchaseDate" type="date" className={`${fieldClass} normal-case`} />
      </div>
      <input name="supplier" placeholder="Supplier (optional)" defaultValue={product.supplier ?? ""} className={fieldClass} />
      <input name="reference" placeholder="Invoice / reference number (optional)" className={fieldClass} />
      <textarea name="notes" placeholder="Notes (optional)" rows={2} className={`${fieldClass} resize-none`} />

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
        <ButtonLabel icon={PurchaseIcon} pending={pending}>
          {pending ? "Recording…" : "Record purchase"}
        </ButtonLabel>
      </button>
    </form>
  );
}
