"use client";

import { useActionState, useEffect, useRef } from "react";
import { todayIsoDate } from "@/core/dates/add-days";
import { createExpense, type ExpenseFormState } from "../actions";
import { ExpenseFieldset } from "./ExpenseFieldset";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddIcon } from "@/core/ui/icons";
import type { SearchableSelectOption } from "@/components/SearchableSelect";

const initialState: ExpenseFormState = { error: null };

export function AddExpenseForm({
  onSuccess,
  staffOptions,
}: {
  onSuccess?: () => void;
  staffOptions: SearchableSelectOption[];
}) {
  const [state, formAction, pending] = useActionState(createExpense, initialState);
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
      <ExpenseFieldset
        defaults={{ category: "", amountRupees: "", gstEnabled: false, gstPercent: "", expenseDate: todayIsoDate(), vendor: "", paymentMethod: "", description: "", notes: "" }}
        staffOptions={staffOptions}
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
        <ButtonLabel icon={AddIcon} pending={pending}>
          {pending ? "Recording…" : "Record expense"}
        </ButtonLabel>
      </button>
    </form>
  );
}
