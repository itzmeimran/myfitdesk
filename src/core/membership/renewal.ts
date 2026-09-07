import { addDaysToIsoDate } from "@/core/dates/add-days";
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

/** A term runs `durationDays` calendar days INCLUDING its start date — a
 * 30-day term starting 1 Sep ends 30 Sep, not 1 Oct. Same convention as
 * sellMembershipCore, kept in one place so the two can't drift. */
export function termEndDate(startDate: string, durationDays: number): string {
  return addDaysToIsoDate(startDate, durationDays - 1);
}
