export type MembershipStatus = "Active" | "Expiring" | "Expired" | "Frozen" | "No plan";

/** How many days out a still-live membership counts as "expiring soon". */
export const EXPIRING_SOON_DAYS = 7;

function isoDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function todayIsoDate(): string {
  return isoDateOnly(new Date());
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDateOnly(d);
}

/** Whole calendar days between two ISO dates (`to` − `from`). Used to work
 * out how many days a frozen membership was paused for, so unfreezing can
 * shift end_date forward by exactly that many days. */
export function daysBetweenIso(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00.000Z`).getTime();
  const b = new Date(`${to}T00:00:00.000Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/**
 * Single source of truth for Active/Expiring/Expired/Frozen.
 *
 * Nothing in this app ever flips `member_subscriptions.status` from
 * `active` to `expired` (no cron/trigger exists — see "Not built yet" in
 * CLAUDE.md), so the stored DB status can't be trusted for a lapsed term.
 * Status is derived from `end_date` at read time for `active` rows. Dates
 * are compared as plain ISO (`date`-only) strings — lexicographic
 * comparison is equivalent to date comparison and sidesteps any timezone
 * drift from parsing through `new Date()`.
 *
 * A `frozen` row is reported as "Frozen" unconditionally, regardless of
 * `end_date` — freezing pauses the clock (see freezeSubscription/
 * unfreezeSubscription in features/subscriptions/actions.ts), so a frozen
 * membership must never show as "Expiring soon" or "Expired" while paused.
 * Before freeze/unfreeze existed, `frozen` fell through to the same
 * end_date comparison as `active`, which was never actually correct.
 *
 * `gracePeriodDays` (organizations.grace_period_days, default 0) delays
 * "Expired" until that many days past `end_date` have actually passed —
 * before this, the term is still past its raw end_date but still shown as
 * "Expiring", matching what a grace period is supposed to mean (still
 * allowed in, not yet cut off). Callers that don't pass it get the exact
 * pre-grace-period behavior (0 days = expire right at end_date). Only
 * wired into per-member status here and into the cron's expired-notice
 * email (src/app/api/cron/reminders) — the Overview/Branches dashboard
 * tiles' aggregate counts were deliberately left alone (see the comment at
 * the top of features/dashboard/queries.ts) since shifting a dashboard
 * tile's definition is more of a product call than a bug fix.
 */
export function deriveMembershipStatus(
  sub: { status: string; end_date: string } | null | undefined,
  todayIso: string = todayIsoDate(),
  gracePeriodDays = 0,
): MembershipStatus {
  if (!sub) return "No plan";
  if (sub.status === "frozen") return "Frozen";
  if (sub.status === "expired") return "Expired"; // defensive: honor it if anything ever sets this directly
  if (sub.status !== "active") return "No plan"; // cancelled, or unknown

  const graceEndIso = addDaysIso(sub.end_date, gracePeriodDays);
  if (graceEndIso < todayIso) return "Expired";
  if (sub.end_date < todayIso) return "Expiring"; // past end_date, still within grace

  const cutoff = addDaysIso(todayIso, EXPIRING_SOON_DAYS);
  return sub.end_date <= cutoff ? "Expiring" : "Active";
}
