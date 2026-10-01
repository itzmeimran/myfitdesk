/** All application wall-clock schedules and default date displays use IST. */
export const APP_TIME_ZONE = "Asia/Kolkata";

/**
 * Converts a wall-clock date (midnight) in `timeZone` to the UTC instant it
 * represents, using only Intl — no timezone-database dependency needed.
 * Standard round-trip trick: format a naive-UTC guess back through the
 * target timezone and through UTC; the difference between those two
 * readings is exactly that timezone's offset at this instant (correctly
 * handling any DST transition on this date, unlike a fixed offset table).
 */
export function zonedMidnightToUtc(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const asZoned = new Date(utcGuess).toLocaleString("en-US", { timeZone });
  const asUtc = new Date(utcGuess).toLocaleString("en-US", { timeZone: "UTC" });
  const offsetMs = new Date(asUtc).getTime() - new Date(asZoned).getTime();
  return new Date(utcGuess + offsetMs);
}

/** Today's calendar date as observed in `timeZone` — not the server's own
 * (UTC on Vercel) local time. */
export function todayPartsInTimeZone(
  timeZone: string,
  now: Date = new Date(),
): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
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
  const { year, month } = todayPartsInTimeZone(timeZone);
  return zonedMidnightToUtc(year, month, 1, timeZone).toISOString();
}

/**
 * ISO instant (UTC) for local midnight at the start of the calendar day
 * `isoDate` ("YYYY-MM-DD") in `timeZone`. The generic form of
 * `startOfMonthUtcIso`, for any range boundary — a report period, a custom
 * date filter — where a bare date string would otherwise be read by
 * Postgres as midnight *UTC* and silently shift every `timestamptz`
 * comparison by the zone's offset.
 */
export function startOfZonedDayUtcIso(isoDate: string, timeZone: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return zonedMidnightToUtc(year, month, day, timeZone).toISOString();
}

/**
 * The calendar day (in `timeZone`) that a `timestamptz` instant falls on,
 * as "YYYY-MM-DD". This is how a payment's `paid_at` is bucketed into the
 * gym's own day/week/month for reporting — using the instant's UTC date
 * instead would move every payment taken after 18:30 IST into the next day.
 */
export function zonedDayIso(instant: string | Date, timeZone: string): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** How far `timeZone`'s wall clock is ahead of UTC at `instantMs`, in ms. */
function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instantMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wallAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wallAsUtc - Math.floor(instantMs / 1000) * 1000;
}

/**
 * The UTC instant at which the wall clock in `timeZone` reads `dateIso`
 * ("YYYY-MM-DD") `time` ("HH:MM", 24h) — what a gym owner means by "9:00 AM
 * on 2 Oct" when the gym is not in the browser's own timezone. Offset is read
 * twice so a time that sits across a DST change still lands on the right side.
 */
export function zonedDateTimeToUtc(dateIso: string, time: string, timeZone: string): Date {
  const [year, month, day] = dateIso.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = zoneOffsetMs(guess, timeZone);
  let instant = guess - first;
  const second = zoneOffsetMs(instant, timeZone);
  if (second !== first) instant = guess - second;
  return new Date(instant);
}
