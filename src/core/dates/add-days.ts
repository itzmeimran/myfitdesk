import { APP_TIME_ZONE, zonedDayIso } from "./timezone";

/** Adds `days` to an ISO date string ("YYYY-MM-DD"), returning an ISO date
 * string. Pure calendar-day arithmetic — no timezone, matching the `date`
 * (not `timestamptz`) columns this operates on. */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Adds whole calendar months to an ISO date ("15 Mar" + 1 = "15 Apr"). When
 * the target month is shorter than the source day, clamps to its last day
 * ("31 Jan" + 1 = "28 Feb") rather than spilling into the next month. */
export function addMonthsToIsoDate(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const totalMonths = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = totalMonths % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const date = new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)));
  return date.toISOString().slice(0, 10);
}

export function todayIsoDate(now: Date = new Date()): string {
  return zonedDayIso(now, APP_TIME_ZONE);
}

/** Formats an ISO date string ("YYYY-MM-DD") for display in server-rendered
 * text (e.g. email templates) — "3 Mar 2027", matching the date style used
 * client-side throughout the dashboard. */
export function formatIsoDateForDisplay(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
