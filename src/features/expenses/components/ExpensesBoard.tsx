"use client";

import { useMemo } from "react";
import { deleteExpense } from "../actions";
import { EditExpenseSheet } from "./EditExpenseSheet";
import { RecurringExpensesList } from "./RecurringExpensesList";
import { SubmitButton } from "@/components/SubmitButton";
import { SectionHeading } from "@/components/SectionHeading";
import { KpiBand } from "@/components/KpiBand";
import { DeleteIcon, RecurringIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { formatMinor } from "@/core/money/format";
import type { ExpenseRow, RecurringExpenseRow } from "../queries";
import type { SearchableSelectOption } from "@/components/SearchableSelect";
import { PaperclipIcon } from "@/core/ui/icons";

/** The entries table's track: date / category / paid to / amount / actions.
 * "Paid to" is the column a phone drops — it is the one field the category
 * and amount already imply most of. */
const ENTRY_GRID =
  "grid-cols-[58px_minmax(0,1fr)_auto_auto] lg:grid-cols-[76px_minmax(160px,1.4fr)_minmax(0,1fr)_130px_82px]";

export function ExpensesBoard({
  expenses,
  recurringExpenses,
  currency,
  isOwner,
  range,
  monthLabel,
  todayIso,
  staffOptions,
  receiptUrls,
}: {
  expenses: ExpenseRow[];
  recurringExpenses: RecurringExpenseRow[];
  currency: string;
  isOwner: boolean;
  range: "month" | "all";
  monthLabel: string;
  todayIso: string;
  staffOptions: SearchableSelectOption[];
  receiptUrls: Record<string, string>;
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

  const recurringMonthlyMinor = useMemo(
    () =>
      recurringExpenses
        .filter((r) => r.active && r.frequency === "monthly")
        .reduce((sum, r) => sum + r.amount_minor, 0),
    [recurringExpenses],
  );
  const activeRecurringCount = recurringExpenses.filter((r) => r.active).length;

  if (!isOwner) {
    return (
      <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
        <span className="font-display text-base">Owner-only</span>
        <p className="text-[12px] text-mute">Expenses are visible to the gym owner only.</p>
      </div>
    );
  }

  const [largestName, largestMinor] = byCategory[0] ?? [null, 0];
  const periodLabel = range === "month" ? monthLabel : "All time";

  return (
    <div className="flex flex-col gap-6 md:gap-7">
      <KpiBand
        heroFill="ink"
        hero={{
          label: "Total expenses",
          value: formatMinor(totalMinor, currency),
          note: `${periodLabel} · ${byCategory.length} categor${byCategory.length === 1 ? "y" : "ies"}`,
        }}
        items={[
          {
            label: "GST included",
            value: formatMinor(gstMinor, currency),
            note: gstMinor > 0 ? "Already inside the total" : "No tax-inclusive entries",
          },
          {
            label: "Largest line",
            value: largestName ?? "—",
            note:
              largestName && totalMinor > 0
                ? `${formatMinor(largestMinor, currency)} · ${Math.round((largestMinor / totalMinor) * 100)}% of total`
                : "Nothing recorded yet",
          },
          {
            label: "Recurring",
            value: formatMinor(recurringMonthlyMinor, currency),
            note: `Per month, ${activeRecurringCount} active charge${activeRecurringCount === 1 ? "" : "s"}`,
          },
        ]}
      />

      {byCategory.length > 0 ? (
        <section className="flex flex-col gap-3">
          <SectionHeading label="Where it went" note="Share of total" />
          <div className="border-[1.5px] border-line bg-paper">
            {byCategory.map(([category, minor], i) => {
              const share = totalMinor > 0 ? Math.round((minor / totalMinor) * 100) : 0;
              const width = largestMinor > 0 ? Math.max(1.5, (minor / largestMinor) * 100) : 0;
              return (
                <div key={category} className="flex flex-col gap-2.5 border-b border-line px-4 py-4 md:px-5">
                  <div className="flex items-baseline gap-3">
                    <span className="text-[10.5px] font-bold tabular-nums text-mute3">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-bold">{category}</span>
                    <span className="text-[11px] tabular-nums text-mute2">{share}%</span>
                    <span className="min-w-[92px] text-right text-[13px] font-bold tabular-nums">
                      {formatMinor(minor, currency)}
                    </span>
                  </div>
                  <div className="h-1.5 bg-sand">
                    <div
                      className={`h-1.5 ${i === 0 ? "bg-accent" : "bg-ink"}`}
                      style={{ width: `${width}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <SectionHeading
          label="Entries"
          note={`${expenses.length} expense${expenses.length === 1 ? "" : "s"}`}
        />
        <div className="border-[1.5px] border-line bg-paper">
          {expenses.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
              <span className="font-display text-base">No expenses recorded</span>
              <p className="text-[12px] text-mute">Record one to start tracking operating costs.</p>
            </div>
          ) : (
            <>
              <div
                className={`grid gap-3 border-b-[1.5px] border-line px-4 py-3 text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute2 md:px-5 ${ENTRY_GRID}`}
              >
                <span>Date</span>
                <span>Category</span>
                <span className="hidden lg:block">Paid to</span>
                <span className="text-right">Amount</span>
                <span className="sr-only">Actions</span>
              </div>
              {expenses.map((e) => (
                <div
                  key={e.id}
                  className={`grid items-center gap-3 border-b border-line px-4 py-3 transition-colors hover:bg-sand/50 md:px-5 ${ENTRY_GRID}`}
                >
                  <span className="text-[11px] tabular-nums text-mute">{shortDate(e.expense_date)}</span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[13px] font-bold">{e.category}</span>
                    {e.is_recurring_generated ? (
                      <RecurringIcon size={11} className="flex-shrink-0 text-mute2" aria-label="Generated by a recurring charge" />
                    ) : null}
                    {receiptUrls[e.id] ? (
                      <a
                        href={receiptUrls[e.id]}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="View receipt"
                        className="flex-shrink-0 text-mute2 hover:text-ink"
                      >
                        <PaperclipIcon size={12} aria-hidden />
                      </a>
                    ) : null}
                  </span>
                  <span className="hidden min-w-0 truncate text-[12px] text-mute lg:block">
                    {e.payee_name ?? e.vendor ?? "—"}
                  </span>
                  <span className="text-right text-[13px] font-bold tabular-nums">
                    {formatMinor(e.total_amount_minor, currency)}
                  </span>
                  <span className="flex items-center justify-end gap-1">
                    <EditExpenseSheet expense={e} staffOptions={staffOptions} receiptUrl={receiptUrls[e.id] ?? null} />
                    <form action={deleteExpense}>
                      <input type="hidden" name="expenseId" value={e.id} />
                      <SubmitButton
                        pendingLabel=""
                        ariaLabel={`Delete ${e.category} expense`}
                        className="flex h-9 w-9 items-center justify-center border-[1.5px] border-transparent text-mute2 transition-colors hover:border-accent/40 hover:text-accent md:h-8 md:w-8"
                      >
                        <DeleteIcon size={ICON_SIZE.button} aria-hidden />
                      </SubmitButton>
                    </form>
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
      </section>

      <RecurringExpensesList
        recurringExpenses={recurringExpenses}
        currency={currency}
        todayIso={todayIso}
      />

    </div>
  );
}

/** "12 Sep" — the design's compact entry date. */
function shortDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });
}
