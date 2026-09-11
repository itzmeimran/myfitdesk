"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createPlan, type CreatePlanState } from "@/features/plans/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddIcon } from "@/core/ui/icons";

const initialState: CreatePlanState = { error: null };

export function CreatePlanForm({ onSuccess }: { onSuccess?: () => void } = {}) {
  const [state, formAction, pending] = useActionState(createPlan, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [gstEnabled, setGstEnabled] = useState(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form
      ref={formRef}
      action={formAction}
      className="flex flex-col gap-3"
    >
      <input
        name="name"
        placeholder="Plan name (e.g. Monthly, Quarterly) *"
        required
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />
      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="durationDays"
          type="number"
          min="1"
          placeholder="Duration (days) *"
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <input
          name="priceRupees"
          placeholder="Price (₹) *"
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </div>

      <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 text-[12.5px] font-bold">
        <input
          type="checkbox"
          name="gstEnabled"
          onChange={(e) => setGstEnabled(e.target.checked)}
          className="h-4 w-4"
        />
        Apply GST to this plan
      </label>
      {gstEnabled ? (
        <input
          name="gstPercent"
          type="number"
          step="0.01"
          min="0"
          max="100"
          placeholder="GST % (blank uses the gym's default)"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      ) : null}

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
          {pending ? "Creating…" : "Create plan"}
        </ButtonLabel>
      </button>
    </form>
  );
}
