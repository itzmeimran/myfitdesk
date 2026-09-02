/** Adds `days` to an ISO date string ("YYYY-MM-DD"), returning an ISO date
 * string. Pure calendar-day arithmetic — no timezone, matching the `date`
 * (not `timestamptz`) columns this operates on. */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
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
