"use client";

import { useActionState, useEffect, useRef } from "react";
import { updateExpense, type ExpenseFormState } from "../actions";
import { ExpenseFieldset } from "./ExpenseFieldset";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";
import type { ExpenseRow } from "../queries";
import type { SearchableSelectOption } from "@/components/SearchableSelect";

const initialState: ExpenseFormState = { error: null };

export function EditExpenseForm({
  expense,
  onSuccess,
  staffOptions,
  receiptUrl,
}: {
  expense: ExpenseRow;
  onSuccess?: () => void;
  staffOptions: SearchableSelectOption[];
  receiptUrl: string | null;
}) {
  const [state, formAction, pending] = useActionState(updateExpense, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="expenseId" value={expense.id} />
      <ExpenseFieldset
        defaults={{
          category: expense.category,
          amountRupees: (expense.amount_minor / 100).toFixed(2),
          gstEnabled: expense.gst_enabled,
          gstPercent: expense.gst_percent !== null ? String(expense.gst_percent) : "",
          expenseDate: expense.expense_date,
          vendor: expense.vendor ?? "",
          paymentMethod: expense.payment_method ?? "",
          description: expense.description ?? "",
          notes: expense.notes ?? "",
          payeeStaffMembershipId: expense.payee_staff_membership_id ?? "",
          receiptName: receiptUrl ? (expense.receipt_path?.toLowerCase().endsWith(".pdf") ? "Receipt on file (PDF)" : "Receipt on file") : null,
          receiptUrl,
        }}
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
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save changes"}
        </ButtonLabel>
      </button>
    </form>
  );
}
