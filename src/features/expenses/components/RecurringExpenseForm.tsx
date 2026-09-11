"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { createRecurringExpense, type RecurringExpenseFormState } from "../actions";
import { SUGGESTED_EXPENSE_CATEGORIES } from "../categories";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RecurringIcon } from "@/core/ui/icons";

const initialState: RecurringExpenseFormState = { error: null };
const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

export function RecurringExpenseForm({ onSuccess }: { onSuccess?: () => void } = {}) {
  const [state, formAction, pending] = useActionState(createRecurringExpense, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [gstEnabled, setGstEnabled] = useState(false);
  const categoryListId = useId();

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <input name="category" list={categoryListId} placeholder="Category *" required className={fieldClass} />
      <datalist id={categoryListId}>
        {SUGGESTED_EXPENSE_CATEGORIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <div className="grid grid-cols-2 gap-2.5">
        <input name="amountRupees" placeholder="Amount (₹) *" required className={fieldClass} />
        <select name="frequency" defaultValue="monthly" className={fieldClass}>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Starts
          <input name="startDate" type="date" required className={`${fieldClass} normal-case tracking-normal`} />
        </label>
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Ends (optional)
          <input name="endDate" type="date" className={`${fieldClass} normal-case tracking-normal`} />
        </label>
      </div>
      <input name="vendor" placeholder="Vendor / payee (optional)" className={fieldClass} />
      <input name="description" placeholder="Description (optional)" className={fieldClass} />

      <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 text-[12.5px] font-bold">
        <input
          type="checkbox"
          name="gstEnabled"
          onChange={(e) => setGstEnabled(e.target.checked)}
          className="h-4 w-4"
        />
        Includes GST
      </label>
      {gstEnabled ? (
        <input name="gstPercent" type="number" step="0.01" min="0" max="100" placeholder="GST % (e.g. 18)" className={fieldClass} />
      ) : null}

      <p className="text-[10.5px] text-mute">
        Generated automatically once per period as a real expense entry, a little after it falls due — nothing is
        created for the past.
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
        <ButtonLabel icon={RecurringIcon} pending={pending}>
          {pending ? "Saving…" : "Save recurring expense"}
        </ButtonLabel>
      </button>
    </form>
  );
}
