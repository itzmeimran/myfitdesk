export type MembershipStatus = "Active" | "Expiring" | "Expired" | "No plan";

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

/**
 * Single source of truth for Active/Expiring/Expired.
 *
 * Nothing in this app ever flips `member_subscriptions.status` from
 * `active` to `expired` (no cron/trigger exists — see "Not built yet" in
 * CLAUDE.md), so the stored DB status can't be trusted for a lapsed term.
 * Status is always derived from `end_date` at read time for `active`/
 * `frozen` rows. Dates are compared as plain ISO (`date`-only) strings —
 * lexicographic comparison is equivalent to date comparison and sidesteps
 * any timezone drift from parsing through `new Date()`.
 */
export function deriveMembershipStatus(
  sub: { status: string; end_date: string } | null | undefined,
  todayIso: string = todayIsoDate(),
): MembershipStatus {
  if (!sub) return "No plan";
  if (sub.status === "expired") return "Expired"; // defensive: honor it if anything ever sets this directly
  if (sub.status !== "active" && sub.status !== "frozen") return "No plan"; // cancelled, or unknown

  if (sub.end_date < todayIso) return "Expired";

  const cutoff = addDaysIso(todayIso, EXPIRING_SOON_DAYS);
  return sub.end_date <= cutoff ? "Expiring" : "Active";
}
