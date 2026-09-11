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
      <ProductFieldset />
      <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
        Opening stock (optional)
        <input
          name="openingStock"
          type="number"
          min="0"
          placeholder="0"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink"
        />
      </label>
      <p className="text-[10.5px] text-mute">
        Recorded as a real purchase at the purchase price above — not a bare stock number — so it shows up in this
        product&apos;s history from day one.
      </p>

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
        <ButtonLabel icon={AddIcon} pending={pending}>
          {pending ? "Adding…" : "Add product"}
        </ButtonLabel>
      </button>
    </form>
  );
}
