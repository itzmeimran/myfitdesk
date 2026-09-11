"use client";

import { useMemo } from "react";
import Link from "next/link";
import { deleteExpense } from "../actions";
import { AddExpenseSheet } from "./AddExpenseSheet";
import { EditExpenseSheet } from "./EditExpenseSheet";
import { RecurringExpensesList } from "./RecurringExpensesList";
import { SubmitButton } from "@/components/SubmitButton";
import { DeleteIcon, RecurringIcon } from "@/core/ui/icons";
import { formatMinor } from "@/core/money/format";
import type { ExpenseRow, RecurringExpenseRow } from "../queries";

export function ExpensesBoard({
  expenses,
  recurringExpenses,
  currency,
  isOwner,
  range,
  monthLabel,
  monthHref,
  allHref,
}: {
  expenses: ExpenseRow[];
  recurringExpenses: RecurringExpenseRow[];
  currency: string;
  isOwner: boolean;
  range: "month" | "all";
  monthLabel: string;
  monthHref: string;
  allHref: string;
}) {
  const totalMinor = useMemo(() => expenses.reduce((sum, e) => sum + e.total_amount_minor, 0), [expenses]);
  const gstMinor = useMemo(() => expenses.reduce((sum, e) => sum + e.gst_amount_minor, 0), [expenses]);
  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of expenses) {
      map.set(e.category, (map.get(e.category) ?? 0) + e.total_amount_minor);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [expenses]);

  if (!isOwner) {
    return (
      <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
        <span className="font-display text-base">Owner-only</span>
        <p className="text-[12px] text-mute">Expenses are visible to the gym owner only.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex border-[1.5px] border-line">
        <Link
          href={monthHref}
          className={`flex min-h-[42px] flex-1 items-center justify-center text-[11.5px] font-bold ${
            range === "month" ? "bg-ink text-paper" : "text-mute hover:bg-sand hover:text-ink"
          }`}
        >
          {monthLabel}
        </Link>
        <Link
          href={allHref}
          className={`flex min-h-[42px] flex-1 items-center justify-center border-l-[1.5px] border-line text-[11.5px] font-bold ${
            range === "all" ? "bg-ink text-paper" : "text-mute hover:bg-sand hover:text-ink"
          }`}
        >
          All time
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="flex min-h-[92px] flex-col gap-1.5 border-[1.5px] border-line p-3">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">Total expenses</span>
          <span className="font-display text-[21px] leading-none tracking-[-0.02em]">{formatMinor(totalMinor, currency)}</span>
        </div>
        <div className="flex min-h-[92px] flex-col gap-1.5 border-[1.5px] border-line p-3">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">GST included</span>
          <span className="font-display text-[21px] leading-none tracking-[-0.02em]">{formatMinor(gstMinor, currency)}</span>
        </div>
      </div>

      {byCategory.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">By category</span>
          {byCategory.map(([category, minor]) => {
            const share = totalMinor > 0 ? Math.round((minor / totalMinor) * 100) : 0;
            return (
              <div key={category} className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-bold">{category}</span>
                  <span className="text-mute">{formatMinor(minor, currency)}</span>
                </div>
                <div className="flex h-1.5 bg-sand">
                  <span className="bg-ink" style={{ width: `${share}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {expenses.length} expense{expenses.length === 1 ? "" : "s"}
        </span>
        {expenses.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
            <span className="font-display text-base">No expenses recorded</span>
            <p className="text-[12px] text-mute">Record one below to start tracking operating costs.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {expenses.map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-2.5 border-[1.5px] border-line p-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 truncate text-[12.5px] font-bold">
                    {e.category}
                    {e.is_recurring_generated ? <RecurringIcon size={11} className="flex-shrink-0 text-mute" aria-hidden /> : null}
                  </span>
                  <span className="truncate text-[10.5px] text-mute">
                    {e.expense_date}
                    {e.vendor ? ` · ${e.vendor}` : ""}
                  </span>
                </div>
                <div className="flex flex-shrink-0 items-center gap-1.5">
                  <span className="font-display text-[15px]">{formatMinor(e.total_amount_minor, currency)}</span>
                  <EditExpenseSheet expense={e} />
                  <form action={deleteExpense}>
                    <input type="hidden" name="expenseId" value={e.id} />
                    <SubmitButton
                      pendingLabel=""
                      className="flex h-8 w-8 items-center justify-center text-mute hover:text-accent"
                    >
                      <DeleteIcon size={15} aria-hidden />
                    </SubmitButton>
                  </form>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <AddExpenseSheet />

      <div className="mt-2 border-t-[1.5px] border-line pt-5">
        <RecurringExpensesList recurringExpenses={recurringExpenses} currency={currency} />
      </div>
    </div>
  );
}
