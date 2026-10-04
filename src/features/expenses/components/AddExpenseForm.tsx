"use client";

import { Button } from "@/components/Button";
import { useActionState, useEffect, useRef } from "react";
import { todayIsoDate } from "@/core/dates/add-days";
import { createExpense, type ExpenseFormState } from "../actions";
import { ExpenseFieldset } from "./ExpenseFieldset";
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

      <Button type="submit" variant="primary" fullWidth icon={AddIcon} pending={pending} pendingLabel="Recording…">Record expense</Button>
    </form>
  );
}
