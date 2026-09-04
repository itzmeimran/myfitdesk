import { todayIsoInTimeZone } from "@/core/membership/status";

/**
 * Wall-clock boundaries resolved into real instants for a given timezone.
 *
 * `payments.paid_at` is a `timestamptz`, so filtering it with a bare date
 * string ("2026-09-01") makes Postgres read that as midnight *UTC*. For an
 * Asia/Kolkata gym that is 05:30 on the 1st local time — so every payment
 * taken in the first five and a half hours of the month was being left out
 * of "Collected this month", and the same window at the far end was being
 * counted into the wrong month. These helpers produce the actual instant
 * the gym's own month starts at.
 */
function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
    .formatToParts(instant)
    .reduce<Record<string, string>>((acc, p) => {
      if (p.type !== "literal") acc[p.type] = p.value;
      return acc;
    }, {});

  const asIfUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asIfUtc - instant.getTime();
}

/** The instant at which the given local wall-clock date starts in `timeZone`. */
export function zonedDateStartUtc(isoDate: string, timeZone: string): Date {
  const guess = Date.UTC(
    Number(isoDate.slice(0, 4)),
    Number(isoDate.slice(5, 7)) - 1,
    Number(isoDate.slice(8, 10)),
  );
  // One refinement pass is enough: the offset is only re-read at an instant
  // already within a few hours of the answer, so a DST edge resolves here.
  const firstPass = guess - timeZoneOffsetMs(new Date(guess), timeZone);
  return new Date(guess - timeZoneOffsetMs(new Date(firstPass), timeZone));
}

/** ISO timestamp for the start of the current month in `timeZone`. */
export function monthStartIsoInTimeZone(timeZone: string): string {
  const today = todayIsoInTimeZone(timeZone);
  return zonedDateStartUtc(`${today.slice(0, 8)}01`, timeZone).toISOString();
}
