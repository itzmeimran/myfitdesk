import { addDaysToIsoDate, addMonthsToIsoDate } from "@/core/dates/add-days";
import { LIVE_TERM_STATUSES, type TermLike } from "@/core/membership/status";

/**
 * Where a newly-bought membership term belongs on a member's timeline.
 *
 * The rule this encodes, and the reason it exists:
 *
 *   - `extend` — the member still holds a term today (or has one already
 *     booked ahead). The new term starts the day AFTER the last one ends, so
 *     paying again never costs the member the days they have already bought.
 *     Renewing on the 7th of a month that runs to the 30th used to start the
 *     new term on the 7th and cancel the old one, silently destroying 23
 *     paid days; that is the defect this replaces.
 *
 *   - `fresh` — nothing live and nothing booked. There is a gap, so there is
 *     nothing to chain onto: the term starts on the day the caller asks for
 *     (the payment date, normally), not back at the old expiry.
 *
 * Chaining onto the LAST end date, not the current one, is what makes
 * repeated renewals stack (Sep → Oct → Nov → Dec) instead of colliding. It
 * is also what keeps `no_overlapping_terms` (the GiST exclusion constraint
 * on member_subscriptions) satisfiable by construction rather than by luck.
 */
export type RenewalBasis = "extend" | "fresh";

export type RenewalPlacement = {
  basis: RenewalBasis;
  /** First day of the new term, "YYYY-MM-DD". */
  startDate: string;
  /** The term the new one is chained onto — null when `basis` is "fresh". */
  anchor: { id: string; endDate: string; frozen: boolean } | null;
};

type PlacementTerm = TermLike & { id: string; deleted_at?: string | null };

/**
 * Terms that still describe time the member owns: live now, or booked to
 * start later. A lapsed term is deliberately excluded — chaining onto one
 * would back-date the new term into a gap the member did not pay for.
 */
export function chainableTerms<T extends PlacementTerm>(terms: T[], todayIso: string): T[] {
  return terms.filter(
    (t) =>
      (LIVE_TERM_STATUSES as readonly string[]).includes(t.status) &&
      !t.deleted_at &&
      t.end_date >= todayIso,
  );
}

export function resolveRenewalPlacement<T extends PlacementTerm>(
  terms: T[],
  todayIso: string,
  /** Where the caller wants a *fresh* term to begin — the payment date in
   * practice. Ignored when chaining, because an extension cannot begin in
   * the middle of a term that is already paid for. */
  requestedStartIso?: string | null,
): RenewalPlacement {
  const chainable = chainableTerms(terms, todayIso);

  if (chainable.length === 0) {
    return { basis: "fresh", startDate: requestedStartIso || todayIso, anchor: null };
  }

  const last = chainable.reduce((best, t) => (t.end_date > best.end_date ? t : best));
  return {
    basis: "extend",
    startDate: addDaysToIsoDate(last.end_date, 1),
    anchor: { id: last.id, endDate: last.end_date, frozen: last.status === "frozen" },
  };
}

/** Plans are stored as a day count, but a plan that is really "N months" is
 * meant to be cut-to-cut: paying on 15 Mar runs to 15 Apr, not to 30 days
 * later. Only the standard month-shaped lengths are treated that way (30 →
 * 1 month, 90 → 3, 180 → 6, 365 → 12 …); anything else — 7, 14, 45 days —
 * stays an exact day count. Returns null for those. */
const CALENDAR_MONTHS_BY_DAYS: Record<number, number> = {
  30: 1, 60: 2, 90: 3, 120: 4, 150: 5, 180: 6,
  210: 7, 240: 8, 270: 9, 300: 10, 330: 11,
  360: 12, 365: 12, 366: 12, 730: 24,
};

export function calendarMonthsForDuration(durationDays: number): number | null {
  return CALENDAR_MONTHS_BY_DAYS[durationDays] ?? null;
}

/**
 * The last day a term covers.
 *
 * Month-shaped plans end on the same day-of-month N months on: start 15 Mar,
 * 1 month → 15 Apr. Other lengths run `durationDays` calendar days INCLUDING
 * the start date (7 days from 1 Sep ends 7 Sep).
 *
 * `previousEnd` is the end of the term this one directly follows (start =
 * previousEnd + 1 day). Chaining month plans off that end date instead of the
 * start is what stops renewals drifting a day later every month: a term that
 * ended 15 Apr is followed by one that starts 16 Apr and ends 15 May, not
 * 16 May. Ignored unless the term genuinely follows on.
 *
 * Kept in one place so the sale, the renewal preview, the parked UPI intent
 * and the forms can't disagree.
 */
export function termEndDate(
  startDate: string,
  durationDays: number,
  previousEnd?: string | null,
): string {
  const months = calendarMonthsForDuration(durationDays);
  if (months === null) return addDaysToIsoDate(startDate, durationDays - 1);
  const followsOn = previousEnd && addDaysToIsoDate(previousEnd, 1) === startDate;
  return addMonthsToIsoDate(followsOn ? previousEnd : startDate, months);
}
