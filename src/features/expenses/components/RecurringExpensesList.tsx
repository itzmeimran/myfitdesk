"use client";

import { toggleRecurringExpense } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SectionHeading } from "@/components/SectionHeading";
import { formatMinor } from "@/core/money/format";
import { RecurringExpenseSheet } from "./RecurringExpenseSheet";
import { nextChargeIso } from "../recurring-schedule";
import { RecurringIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BTN_SECONDARY_SM } from "@/core/ui/button-styles";
import type { RecurringExpenseRow } from "../queries";

const FREQUENCY_LABEL: Record<RecurringExpenseRow["frequency"], string> = {
  weekly: "weekly",
  monthly: "monthly",
  yearly: "yearly",
};

export function RecurringExpensesList({
  recurringExpenses,
  currency,
  todayIso,
}: {
  recurringExpenses: RecurringExpenseRow[];
  currency: string;
  /** Today in the branch's own timezone, for the derived "next charge" date. */
  todayIso: string;
}) {
  return (
    <section className="flex flex-col gap-3">
      <SectionHeading
        label="Recurring"
        action={<RecurringExpenseSheet label="Add recurring" className={BTN_SECONDARY_SM} />}
      />
      {recurringExpenses.length === 0 ? (
        <p className="border-[1.5px] border-line bg-paper px-4 py-8 text-center text-[12px] text-mute">
          No recurring expenses set up — rent, salaries and subscriptions can be added once and generated
          automatically each period.
        </p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {recurringExpenses.map((r) => {
            const next = r.active ? nextChargeIso(r, todayIso) : null;
            return (
              <div
                key={r.id}
                className={`flex flex-wrap items-center gap-3.5 border-[1.5px] border-line bg-paper px-4 py-4 md:px-5 ${
                  r.active ? "" : "opacity-60"
                }`}
              >
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center border-[1.5px] border-line text-mute">
                  <RecurringIcon size={ICON_SIZE.button} aria-hidden />
                </span>
                <span className="flex min-w-[140px] flex-1 flex-col gap-1">
                  <span className="truncate text-[13px] font-bold">{r.category}</span>
                  <span className="text-[11.5px] text-mute">
                    {formatMinor(r.amount_minor, currency)} {FREQUENCY_LABEL[r.frequency]}
                    {r.vendor ? ` · ${r.vendor}` : ""}
                    {next ? ` · next charge ${longDate(next)}` : r.active ? "" : " · paused"}
                  </span>
                </span>
                <form action={toggleRecurringExpense} className="flex-shrink-0">
                  <input type="hidden" name="recurringExpenseId" value={r.id} />
                  <input type="hidden" name="active" value={String(!r.active)} />
                  <SubmitButton
                    pendingLabel="Saving…"
                    className={`${BTN_SECONDARY_SM} uppercase tracking-[0.08em] ${
                      r.active ? "hover:border-accent hover:text-accent" : ""
                    }`}
                  >
                    {r.active ? "Deactivate" : "Activate"}
                  </SubmitButton>
                </form>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** "1 Oct 2026" — the design's next-charge date. */
function longDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
