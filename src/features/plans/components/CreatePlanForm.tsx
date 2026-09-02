"use client";

import { useActionState, useEffect, useRef } from "react";
import { createPlan, type CreatePlanState } from "@/features/plans/actions";

const initialState: CreatePlanState = { error: null };

export function CreatePlanForm() {
  const [state, formAction, pending] = useActionState(createPlan, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
    }
    wasPending.current = pending;
  }, [pending, state.error]);

  return (
    <form
      ref={formRef}
      action={formAction}
      className="flex flex-col gap-3 border-[1.5px] border-line p-4"
    >
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Add a plan
      </span>

      <input
        name="name"
        placeholder="Plan name (e.g. Monthly, Quarterly)"
        required
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />
      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="durationDays"
          type="number"
          min="1"
          placeholder="Duration (days)"
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <input
          name="priceRupees"
          placeholder="Price (₹)"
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
        className="bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        {pending ? "Adding…" : "Add plan"}
      </button>
    </form>
  );
}
