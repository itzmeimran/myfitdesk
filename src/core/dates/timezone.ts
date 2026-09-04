/**
 * Converts a wall-clock date (midnight) in `timeZone` to the UTC instant it
 * represents, using only Intl — no timezone-database dependency needed.
 * Standard round-trip trick: format a naive-UTC guess back through the
 * target timezone and through UTC; the difference between those two
 * readings is exactly that timezone's offset at this instant (correctly
 * handling any DST transition on this date, unlike a fixed offset table).
 */
function zonedMidnightToUtc(year: number, month: number, day: number, timeZone: string): Date {
  const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const asZoned = new Date(utcGuess).toLocaleString("en-US", { timeZone });
  const asUtc = new Date(utcGuess).toLocaleString("en-US", { timeZone: "UTC" });
  const offsetMs = new Date(asUtc).getTime() - new Date(asZoned).getTime();
  return new Date(utcGuess + offsetMs);
}

/** Today's calendar date as observed in `timeZone` — not the server's own
 * (UTC on Vercel) local time. */
function todayInTimeZone(timeZone: string): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month") };
}

/**
 * ISO instant (UTC) for local midnight on the 1st of the current month, as
 * observed in `timeZone` — the correct "this month" boundary for a gym in
 * that timezone. Revenue queries were previously computing this from the
 * server's own local time (`new Date().getFullYear()`/`getMonth()`, which
 * is UTC on Vercel), so a payment taken in the early hours IST on the 1st
 * of the month landed in the previous month's total.
 */
export function startOfMonthUtcIso(timeZone: string): string {
  const { year, month } = todayInTimeZone(timeZone);
  return zonedMidnightToUtc(year, month, 1, timeZone).toISOString();
}
