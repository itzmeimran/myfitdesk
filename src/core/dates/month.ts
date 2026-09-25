/**
 * Pure `"YYYY-MM"` month arithmetic for the Expenses screen's calendar-style
 * month picker (see `@/components/MonthNav`) — every function takes and
 * returns a plain ISO month string, never a `Date` object, so nothing here
 * can leak a host-timezone-dependent instant to a caller. `Date.UTC` is used
 * internally purely as day-count arithmetic on a date that's never rendered
 * as a real moment in time, the same trick `add-days.ts` already uses for
 * calendar dates.
 */

const MONTH_ISO = /^\d{4}-\d{2}$/;

export function isValidMonthIso(value: string | null | undefined): value is string {
  return typeof value === "string" && MONTH_ISO.test(value);
}

/** `shiftMonthIso("2026-12", 1)` → `"2027-01"`. */
export function shiftMonthIso(monthIso: string, delta: number): string {
  const [year, month] = monthIso.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The last calendar day of the given month, as `"YYYY-MM-DD"`. */
export function lastDayOfMonthIso(monthIso: string): string {
  const [year, month] = monthIso.split("-").map(Number);
  // Day 0 of the next month is the last day of this one.
  const d = new Date(Date.UTC(year, month, 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** Clamps a month to never be later than `maxMonthIso` — so a hand-edited
 * URL can't request a month that hasn't happened yet. Plain string
 * comparison is safe: "YYYY-MM" sorts lexicographically in the same order
 * it sorts chronologically. */
export function clampMonthIso(monthIso: string, maxMonthIso: string): string {
  return monthIso > maxMonthIso ? maxMonthIso : monthIso;
}

/** "September 2026". */
export function monthLabelFromIso(monthIso: string): string {
  return new Date(`${monthIso}-01T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
