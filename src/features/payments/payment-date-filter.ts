import { todayIsoInTimeZone } from "@/core/membership/status";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { addDaysToIsoDate } from "@/core/dates/add-days";
import { bucketKeyFor, isValidIsoDate, type WeekStart } from "@/features/reports/period";

export const PAYMENT_DATE_PRESETS = ["today", "week", "month"] as const;
export type PaymentDatePreset = (typeof PAYMENT_DATE_PRESETS)[number];

export type PaymentDateRange = {
  /** Calendar days, inclusive — what the UI shows/echoes back into the
   * custom-range inputs. */
  fromIso: string;
  toIso: string;
  /** `paid_at` bounds already resolved to UTC instants in the branch's own
   * timezone — `toInstant` is EXCLUSIVE (start of the day after `toIso`),
   * matching listPaymentsForBranch's own contract. */
  fromInstant: string;
  toInstant: string;
  label: string;
  /** True when a custom `from`/`to` arrived reversed and was swapped rather
   * than rejected — same "day it out" spirit as period.ts elsewhere. */
  wasReversed: boolean;
};

/**
 * Resolves the Transactions screen's date filter from URL search params —
 * `null` means no filter (all time). Quick presets are always *to-date*
 * (matching "This month" on Financial Reports/Expenses, not a full future
 * week/month), and "This week" respects the gym's own `week_start` setting
 * via the same `bucketKeyFor` Financial Reports already uses, rather than a
 * second week-boundary implementation.
 */
export function resolvePaymentDateFilter(
  params: { range?: string; from?: string; to?: string },
  timeZone: string,
  weekStart: WeekStart,
): PaymentDateRange | null {
  const todayIso = todayIsoInTimeZone(timeZone);
  let fromIso: string;
  let toIso: string;
  let label: string;
  let wasReversed = false;

  if (params.range === "today") {
    fromIso = todayIso;
    toIso = todayIso;
    label = "Today";
  } else if (params.range === "week") {
    fromIso = bucketKeyFor(todayIso, "week", weekStart);
    toIso = todayIso;
    label = "This week";
  } else if (params.range === "month") {
    fromIso = `${todayIso.slice(0, 7)}-01`;
    toIso = todayIso;
    label = "This month";
  } else if (params.range === "custom" && params.from && params.to && isValidIsoDate(params.from) && isValidIsoDate(params.to)) {
    let f = params.from;
    let t = params.to;
    if (f > t) {
      [f, t] = [t, f];
      wasReversed = true;
    }
    fromIso = f;
    toIso = t;
    label = fromIso === toIso ? fromIso : `${fromIso} – ${toIso}`;
  } else {
    return null;
  }

  return {
    fromIso,
    toIso,
    fromInstant: startOfZonedDayUtcIso(fromIso, timeZone),
    toInstant: startOfZonedDayUtcIso(addDaysToIsoDate(toIso, 1), timeZone),
    label,
    wasReversed,
  };
}
