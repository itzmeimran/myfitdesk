import { APP_TIME_ZONE, zonedDayIso } from "@/core/dates/timezone";

export type MembershipStatus = "Active" | "Expiring" | "Expired" | "Frozen" | "No plan";

/** How many days out a still-live membership counts as "expiring soon". */
export const EXPIRING_SOON_DAYS = 7;

/** How many days after `end_date` a lapsed membership triggers the single
 * automated post-expiry WhatsApp message
 * (whatsapp_integrations.expired_reminder_enabled). Deliberately independent
 * of `EXPIRING_SOON_DAYS`/the org's own grace period — this is a fixed,
 * short "did this person actually fall through the cracks" window, not a
 * billing/grace concept, and deliberately short so the message still reads
 * as timely. Owner decision, 2026-09-28: 1 day after expiry, not 2 — the
 * whole point of the before-expiry ladder + this message is to reach a
 * member while it's still fresh.
 *
 * This used to also be the *display* window for "recently expired" lists
 * (the Expiry Watch page, the Overview tiles) — split out into
 * `RECENTLY_EXPIRED_DISPLAY_DAYS` below because those two purposes want
 * different numbers: a message a day late is fine, a list of expired
 * members that forgets everyone who lapsed more than a day ago is not. */
export const RECENTLY_EXPIRED_DAYS = 1;

/** How many days back the app looks when *showing* a list or count of
 * expired/lapsed members — the Overview "Expired" tile, the "Lapsed
 * memberships" card, and the Expiry Watch page's "Recently expired" section.
 * Kept separate from `RECENTLY_EXPIRED_DAYS` (the automated WhatsApp
 * message's own, much shorter, timing) on purpose — see that constant's own
 * comment. */
export const RECENTLY_EXPIRED_DISPLAY_DAYS = 30;

/** Expiry Watch and the Overview tile show the same upcoming window. */
export const UPCOMING_EXPIRY_WATCH_DAYS = EXPIRING_SOON_DAYS;

/** Statuses whose `end_date` still describes a real term the member holds.
 * `cancelled` terms are superseded (see sellMembership) and never counted;
 * `expired` is honoured wherever it appears, even though nothing in this
 * app sets it today. */
export const LIVE_TERM_STATUSES = ["active", "frozen"] as const;
export const COUNTABLE_TERM_STATUSES = ["active", "frozen", "expired"] as const;

/**
 * "Today" as the gym experiences it, not as UTC does.
 *
 * Every date this app compares against (`start_date`, `end_date`) is a
 * plain Postgres `date` written in the gym's own local terms. Deriving
 * today from `new Date().toISOString()` instead put the whole app on the
 * UTC date, so for an Asia/Kolkata gym every day between 00:00 and 05:30
 * IST the dashboard was still answering for *yesterday* — a membership
 * that lapsed overnight kept counting as active until half past five in
 * the morning. `en-CA` formats as YYYY-MM-DD, which is exactly the ISO
 * date shape the rest of this module compares lexicographically.
 */
export function todayIsoInTimeZone(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** IST fallback for the few call sites with no branch/org timezone in hand.
 * Prefer `todayIsoInTimeZone` wherever a timezone is available. */
export function todayIsoDate(now: Date = new Date()): string {
  return zonedDayIso(now, APP_TIME_ZONE);
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `fromIso` to `toIso` (negative if `toIso` is earlier).
 * Also used to work out how many days a frozen membership was paused for,
 * so unfreezing can shift end_date forward by exactly that many days. */
export function daysBetweenIso(fromIso: string, toIso: string): number {
  return Math.round(
    (new Date(`${toIso}T00:00:00.000Z`).getTime() - new Date(`${fromIso}T00:00:00.000Z`).getTime()) /
      86_400_000,
  );
}

export type TermLike = {
  status: string;
  start_date?: string | null;
  end_date: string;
  /** Renewals only extend coverage inside the same plan group. Optional so
   * older/pure callers that pre-date plan groups keep member-wide behavior. */
  group_id?: string | null;
};

/** A term the member holds *right now* — started on or before today, not
 * yet ended. A term that hasn't started yet is a future booking, not a
 * live membership, and must never count toward "active". */
export function isLiveTerm(sub: TermLike, todayIso: string): boolean {
  if (!(LIVE_TERM_STATUSES as readonly string[]).includes(sub.status)) return false;
  if (sub.start_date && sub.start_date > todayIso) return false;
  return sub.end_date >= todayIso;
}

/** A term that has already run out. Includes rows explicitly marked
 * `expired`, which the previous `status in ('active','frozen')` filter
 * silently dropped from the Expired tile entirely. */
export function isLapsedTerm(sub: TermLike, todayIso: string): boolean {
  if (!(COUNTABLE_TERM_STATUSES as readonly string[]).includes(sub.status)) return false;
  if (sub.status === "expired") return true;
  return sub.end_date < todayIso;
}

/**
 * The one term that represents a member's membership right now.
 *
 * A member legitimately has several rows — a renewal booked to start when
 * the current one ends, plus every term they've already used up. Order of
 * preference: the live term (latest-ending if somehow more than one), then
 * the soonest upcoming term, then the most recently lapsed one. Picking
 * "highest end_date" instead — what the members list used to do — surfaced
 * a renewal that hasn't started yet as the member's current plan.
 */
export function pickCurrentTerm<T extends TermLike>(subs: T[], todayIso: string): T | null {
  if (subs.length === 0) return null;

  const live = subs.filter((s) => isLiveTerm(s, todayIso));
  if (live.length > 0) {
    return live.reduce((best, s) => (s.end_date > best.end_date ? s : best));
  }

  const upcoming = subs.filter(
    (s) =>
      (LIVE_TERM_STATUSES as readonly string[]).includes(s.status) &&
      s.start_date != null &&
      s.start_date > todayIso,
  );
  if (upcoming.length > 0) {
    return upcoming.reduce((best, s) => ((s.start_date ?? "") < (best.start_date ?? "") ? s : best));
  }

  const lapsed = subs.filter((s) => isLapsedTerm(s, todayIso));
  if (lapsed.length > 0) {
    return lapsed.reduce((best, s) => (s.end_date > best.end_date ? s : best));
  }

  return null;
}


/**
 * Single source of truth for Active/Expiring/Expired/Frozen.
 *
 * Nothing in this app ever flips `member_subscriptions.status` from
 * `active` to `expired` (no cron/trigger exists — see "Not built yet" in
 * CLAUDE.md), so the stored DB status can't be trusted for a lapsed term.
 * Status is derived from the dates at read time for live rows. Dates are
 * compared as plain ISO (`date`-only) strings — lexicographic comparison is
 * equivalent to date comparison and sidesteps any timezone drift from
 * parsing through `new Date()`.
 *
 * A `frozen` row is reported as "Frozen" unconditionally, regardless of
 * `end_date` — freezing pauses the clock (see freezeSubscription/
 * unfreezeSubscription in features/subscriptions/actions.ts), so a frozen
 * membership must never show as "Expiring soon" or "Expired" while paused.
 * Before freeze/unfreeze existed, `frozen` fell through to the same
 * end_date comparison as `active`, which was never actually correct.
 *
 * The expiry date itself is "Expired" unless a paid continuation extends
 * coverage (resolved by deriveMemberStatus). Grace periods control reminder
 * timing independently; they never relabel an ended membership as Expiring.
 */
export function deriveMembershipStatus(
  sub: TermLike | null | undefined,
  todayIso: string = todayIsoDate(),
): MembershipStatus {
  if (!sub) return "No plan";
  if (sub.status === "frozen") return "Frozen";
  if (sub.status === "expired") return "Expired"; // defensive: honor it if anything ever sets this directly
  if (!(LIVE_TERM_STATUSES as readonly string[]).includes(sub.status)) return "No plan"; // cancelled, or unknown

  // Booked but not started — the member holds no membership today.
  if (sub.start_date && sub.start_date > todayIso) return "No plan";

  if (sub.end_date <= todayIso) return "Expired";

  const cutoff = addDaysIso(todayIso, EXPIRING_SOON_DAYS);
  return sub.end_date <= cutoff ? "Expiring" : "Active";
}

/**
 * Wording only: on the day a membership ends, the person at the desk reads it as "Expiring today",
 * not "Expired". The derived status stays "Expired" (counts, reminders and door access all key off
 * it), so this must never be used to decide anything — only to pick the label.
 */
export function isExpiringToday(status: MembershipStatus, coverageEndIso: string | null | undefined, todayIso: string): boolean {
  return status === "Expired" && coverageEndIso === todayIso;
}

/**
 * The start date of a paid term that hasn't begun yet, when that is why the
 * member reads "No plan" — otherwise null. Lets a screen say "Starts 7 Oct"
 * rather than "No plan" next to a plan, a price and a period that are all
 * plainly there. The derived status itself is unchanged, so counts, filters
 * and reminders still treat the member as holding no membership today.
 */
export function bookedStartDate(subs: TermLike[], todayIso: string): string | null {
  if (deriveMemberStatus(subs, todayIso) !== "No plan") return null;
  const current = pickCurrentTerm(subs, todayIso);
  return current?.start_date && current.start_date > todayIso ? current.start_date : null;
}

/** Status for a member from their full set of terms — resolves which term
 * counts first, so callers can't disagree about that. */
export function deriveMemberStatus(
  subs: TermLike[],
  todayIso: string,
): MembershipStatus {
  const current = pickCurrentTerm(subs, todayIso);
  if (!current) return "No plan";

  const coverageEnd = membershipCoverageEndDate(subs, todayIso);
  return deriveMembershipStatus(
    coverageEnd && coverageEnd > current.end_date
      ? { ...current, end_date: coverageEnd }
      : current,
    todayIso,
  );
}

/**
 * The last continuously-paid day belonging to the term in use today.
 *
 * A renewal is stored as a separate future row beginning the day after the
 * current row ends. Looking only at the current row therefore says
 * "Expiring" even after the member has paid. Walk the contiguous chain in
 * the same plan group and use its final end date for the display status.
 * A deliberately scheduled gap, or a future term in another group, does not
 * hide a real expiry.
 */
export function membershipCoverageEndDate(subs: TermLike[], todayIso: string): string | null {
  const current = pickCurrentTerm(subs, todayIso);
  if (!current) return null;

  const currentIsLive =
    (LIVE_TERM_STATUSES as readonly string[]).includes(current.status) &&
    (!current.start_date || current.start_date <= todayIso) &&
    current.end_date >= todayIso;
  if (!currentIsLive || current.status === "frozen") return current.end_date;

  const groupAware = current.group_id != null;
  let coverageEnd = current.end_date;

  // Each pass consumes one link in the renewal chain. Terms cannot overlap
  // inside a group, but choosing the furthest end is defensive against bad
  // legacy data and guarantees progress.
  for (;;) {
    const nextStart = addDaysIso(coverageEnd, 1);
    const next = subs
      .filter(
        (term) =>
          term !== current &&
          (LIVE_TERM_STATUSES as readonly string[]).includes(term.status) &&
          term.start_date === nextStart &&
          (!groupAware || term.group_id === current.group_id) &&
          term.end_date > coverageEnd,
      )
      .reduce<TermLike | null>((best, term) => (!best || term.end_date > best.end_date ? term : best), null);
    if (!next) break;
    coverageEnd = next.end_date;
  }

  return coverageEnd;
}

/** The three buckets bulk renewal reminders group members into. */
export type BulkReminderCategory = "due" | "expiring_soon" | "expired";

/**
 * Expiry-day memberships belong to the expired bucket. After that date,
 * the existing grace-period reminder policy can still classify them as due.
 * Active/Frozen/No plan never get a bulk-reminder category.
 */
export function deriveBulkReminderCategory(
  sub: TermLike | null | undefined,
  todayIso: string,
  gracePeriodDays = 0,
): BulkReminderCategory | null {
  const status = deriveMembershipStatus(sub, todayIso);
  if (status === "Expired") {
    if (sub?.status === "active" && sub.end_date < todayIso && addDaysIso(sub.end_date, gracePeriodDays) >= todayIso) {
      return "due";
    }
    return "expired";
  }
  return status === "Expiring" ? "expiring_soon" : null;
}

/**
 * Bulk-reminder bucket for a *member*, resolved from every term they hold.
 *
 * `deriveBulkReminderCategory` alone looks at one row, so a member whose
 * current row ends today but who has paid for a chained continuation was
 * judged on the old row and landed in "expired" while the Members list (which
 * follows the chain through `deriveMemberStatus`) called them Expiring or
 * Active. The returned `term` carries the coverage-adjusted end date, so the
 * date in the message is the one the member actually expires on.
 */
export function resolveBulkReminderTarget<T extends TermLike>(
  subs: T[],
  todayIso: string,
  gracePeriodDays = 0,
): { term: T; category: BulkReminderCategory } | null {
  const current = pickCurrentTerm(subs, todayIso);
  if (!current) return null;
  if (deriveMemberStatus(subs, todayIso) === "Active") return null;

  const coverageEnd = membershipCoverageEndDate(subs, todayIso);
  const term = coverageEnd && coverageEnd > current.end_date ? { ...current, end_date: coverageEnd } : current;
  const category = deriveBulkReminderCategory(term, todayIso, gracePeriodDays);
  return category ? { term, category } : null;
}
