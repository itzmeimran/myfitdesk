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
