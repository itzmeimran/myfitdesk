"use client";

import { toggleRecurringExpense } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { formatMinor } from "@/core/money/format";
import { RecurringExpenseSheet } from "./RecurringExpenseSheet";
import type { RecurringExpenseRow } from "../queries";

const FREQUENCY_LABEL: Record<RecurringExpenseRow["frequency"], string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

export function RecurringExpensesList({
  recurringExpenses,
  currency,
}: {
  recurringExpenses: RecurringExpenseRow[];
  currency: string;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Recurring expenses</span>
      {recurringExpenses.length === 0 ? (
        <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12px] text-mute">
          No recurring expenses set up — rent, salaries and subscriptions can be added once and generated
          automatically each period.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {recurringExpenses.map((r) => (
            <div key={r.id} className={`flex items-center justify-between gap-3 border-[1.5px] border-line p-2.5 ${r.active ? "" : "opacity-60"}`}>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[12.5px] font-bold">{r.category}</span>
                <span className="text-[10.5px] text-mute">
                  {formatMinor(r.amount_minor, currency)} · {FREQUENCY_LABEL[r.frequency]}
                  {r.vendor ? ` · ${r.vendor}` : ""}
                </span>
              </div>
              <form action={toggleRecurringExpense}>
                <input type="hidden" name="recurringExpenseId" value={r.id} />
                <input type="hidden" name="active" value={String(!r.active)} />
                <SubmitButton
                  pendingLabel="Saving…"
                  className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute hover:border-ink hover:text-ink"
                >
                  {r.active ? "Deactivate" : "Activate"}
                </SubmitButton>
              </form>
            </div>
          ))}
        </div>
      )}
      <RecurringExpenseSheet />
    </div>
  );
}
