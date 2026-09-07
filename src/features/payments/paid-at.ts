import "server-only";
import { todayIsoInTimeZone, daysBetweenIso } from "@/core/membership/status";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12) return false;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d >= 1 && d <= lastDay;
}

export type PaidAtResolution = { instant: string; error?: undefined } | { instant?: undefined; error: string };

/**
 * Resolves the Record Payment form's optional "Payment date" into the UTC
 * instant stored in `payments.paid_at`.
 *
 * `paid_at` previously always defaulted to `now()` at insert time — it was
 * never actually "the day the gym received the money", just "the moment
 * this row was created", with no way to backdate a payment entered late.
 * `created_at` (also `default now()`, never touched after insert) already
 * gives us a genuine "recorded at" timestamp for free, so the only change
 * needed is letting `paid_at` diverge from it when the owner says the money
 * actually arrived on an earlier day.
 *
 * A missing date (every existing call site that doesn't pass one) keeps the
 * exact previous behavior: `paid_at = now()`. Today's date (in the member's
 * own branch timezone) also resolves to the exact current instant, so nothing
 * changes for the common "record today's payment" case — no precision is
 * lost and existing same-day ordering is unaffected.
 *
 * A backdated date shifts `now` back by that many whole days rather than
 * snapping to local midnight in that timezone: midnight would print as the
 * *previous* calendar day wherever this app formats a timestamp without an
 * explicit `timeZone` (a real, pre-existing pattern here — see
 * CLAUDE.md's recurring "UTC vs gym-local day" bug class, e.g. P0.1).
 * Shifting by whole days sidesteps that instead of requiring every display
 * site to be fixed as a precondition, and this app's supported branch
 * timezones (India/UAE/Singapore, none observing DST) means a day is always
 * exactly 86,400,000ms with no transition to account for.
 */
export function resolvePaidAtInstant(
  paidAtDateRaw: string | null | undefined,
  timeZone: string,
): PaidAtResolution {
  if (!paidAtDateRaw) return { instant: new Date().toISOString() };

  if (!isValidCalendarDate(paidAtDateRaw)) {
    return { error: "Enter a valid payment date." };
  }

  const todayIso = todayIsoInTimeZone(timeZone);
  if (paidAtDateRaw > todayIso) {
    return { error: "Payment date can't be in the future." };
  }
  if (paidAtDateRaw === todayIso) {
    return { instant: new Date().toISOString() };
  }

  const daysAgo = daysBetweenIso(paidAtDateRaw, todayIso);
  return { instant: new Date(Date.now() - daysAgo * 86_400_000).toISOString() };
}
