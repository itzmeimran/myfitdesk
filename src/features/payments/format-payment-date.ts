import { zonedDayIso } from "@/core/dates/timezone";

/**
 * Formats a `payments.paid_at` (or `created_at`) instant as the calendar day
 * it represents in the branch's own timezone — resolving the day first via
 * `zonedDayIso`, then formatting that plain date pinned to `timeZone: "UTC"`
 * so no further shift can happen. Several call sites previously formatted
 * `paid_at` with no explicit timezone at all, which reads in the server
 * runtime's own default zone (UTC on Vercel) and can print the *previous*
 * calendar day for a payment taken in the evening in a positive-UTC-offset
 * timezone — the same bug class P0.1 fixed elsewhere in this app.
 */
export function paymentDateLabel(instant: string, timeZone: string, withYear = false): string {
  const isoDay = zonedDayIso(instant, timeZone);
  return new Date(`${isoDay}T00:00:00.000Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  });
}

/** Whether two instants fall on different calendar days in `timeZone` — used
 * to decide whether "Recorded" needs to be shown at all next to "Payment
 * date": a payment entered the same day it was received doesn't need the
 * date repeated twice. */
export function differsByDay(a: string, b: string, timeZone: string): boolean {
  return zonedDayIso(a, timeZone) !== zonedDayIso(b, timeZone);
}
