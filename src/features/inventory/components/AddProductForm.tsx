"use client";

import { useActionState, useEffect, useRef } from "react";
import { createProduct, type ProductFormState } from "../actions";
import { ProductFieldset } from "./ProductFieldset";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddIcon } from "@/core/ui/icons";

const initialState: ProductFormState = { error: null };

export function AddProductForm({ onSuccess }: { onSuccess?: () => void } = {}) {
  const [state, formAction, pending] = useActionState(createProduct, initialState);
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
      <ProductFieldset showExpiry={false} />
      <fieldset className="flex flex-col gap-2.5 border-[1.5px] border-line p-3">
        <legend className="px-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Opening stock</legend>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
            Opening quantity
            <input name="openingStock" type="number" inputMode="numeric" min="0" placeholder="0" className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink" />
          </label>
          <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
            Purchase / received date
            <input name="openingReceivedDate" type="date" className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink" />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Expiry date
          <input name="expiryDate" type="date" className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink" />
        </label>
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Notes
          <textarea name="openingNotes" rows={2} placeholder="Optional opening stock note" className="resize-none border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink" />
        </label>
        <p className="text-[10.5px] text-mute">Any opening quantity is recorded as an “Opening stock” movement at the purchase price above.</p>
      </fieldset>

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex min-h-[46px] items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={AddIcon} pending={pending}>
          {pending ? "Adding…" : "Add product"}
        </ButtonLabel>
      </button>
    </form>
  );
}
