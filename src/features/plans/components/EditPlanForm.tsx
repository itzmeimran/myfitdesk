"use client";

import { useActionState, useEffect, useRef } from "react";
import { updatePlan, type UpdatePlanState } from "@/features/plans/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";

const initialState: UpdatePlanState = { error: null };

export function EditPlanForm({
  planId,
  defaultName,
  defaultDurationDays,
  defaultPriceRupees,
  onSuccess,
}: {
  planId: string;
  defaultName: string;
  defaultDurationDays: number;
  defaultPriceRupees: string;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(updatePlan, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="planId" value={planId} />
      <input
        name="name"
        placeholder="Plan name (e.g. Monthly, Quarterly) *"
        // `key` is load-bearing: React resets an uncontrolled field once a form
        // Action completes, so re-keying on the echoed submission is what puts
        // the owner's own text back after a rejected save.
        key={`name:${state.values?.name ?? defaultName}`}
        defaultValue={state.values?.name ?? defaultName}
        required
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />
      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="durationDays"
          type="number"
          min="1"
          placeholder="Duration (days) *"
          key={`durationDays:${state.values?.durationDays ?? String(defaultDurationDays)}`}
          defaultValue={state.values?.durationDays ?? String(defaultDurationDays)}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <input
          name="priceRupees"
          placeholder="Price (₹) *"
          key={`priceRupees:${state.values?.priceRupees ?? defaultPriceRupees}`}
          defaultValue={state.values?.priceRupees ?? defaultPriceRupees}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </div>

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
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save changes"}
        </ButtonLabel>
      </button>
    </form>
  );
}
