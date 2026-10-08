"use client";
import { prepareInventorySubmission } from "../submission";
import { useToast } from "@/components/Toast";
import { Button } from "@/components/Button";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { DatePicker } from "@/components/DatePicker";


import { useActionState, useEffect, useRef } from "react";
import { createProduct, type ProductFormState } from "../actions";
import { ProductFieldset } from "./ProductFieldset";
import { AddIcon } from "@/core/ui/icons";

const initialState: ProductFormState = { error: null };

export function AddProductForm({ branchId, onSuccess }: { branchId: string; onSuccess?: () => void }) {
  const [state, formAction, pending] = useActionState(createProduct, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      if (state.warning) toast.reminder(state.warning, { label: "Open product", href: `/dashboard/inventory/${state.productId}?branch=${branchId}` });
      else toast.success("Product and opening stock saved.");
      formRef.current?.reset();
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess, state.warning, state.productId, toast, branchId]);

  return (
    <form ref={formRef} action={formAction} onSubmit={(event) => prepareInventorySubmission(event.currentTarget)} className="flex flex-col gap-3">
      <input type="hidden" name="branchId" value={branchId} />
      <input type="hidden" name="idempotencyKey" defaultValue="" />
      <ProductFieldset showExpiry={false} />
      <fieldset className="flex flex-col gap-2.5 border-[1.5px] border-line p-3">
        <legend className="px-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Opening stock</legend>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
            Opening quantity
            <input name="openingStock" type="number" inputMode="numeric" min="0" max="100000" placeholder="0" className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink" />
          </label>
          <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
            Purchase / received date
            <DatePicker name="openingReceivedDate"
defaultValue={todayIsoInTimeZone("Asia/Kolkata")} max={todayIsoInTimeZone("Asia/Kolkata")} ariaLabel="Opening stock received date"
size="field" />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Expiry date
          <DatePicker name="expiryDate"
ariaLabel={"expiryDate"}
size="field" />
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

      <Button type="submit" variant="primary" fullWidth icon={AddIcon} pending={pending} pendingLabel="Adding…">Add product</Button>
    </form>
  );
}
