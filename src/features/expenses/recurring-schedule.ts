/** Pure date logic for the recurring-expenses cron — no Supabase, no
 * side effects, so it's testable on its own. The actual dedupe guarantee
 * lives in the database (recurring_expense_dispatches' unique index on
 * (recurring_expense_id, period_key), migration 0058), not here: this only
 * has to compute the *current* period key correctly. A cron run that fires
 * more than once for the same period is safe by construction — the second
 * attempt's insert just hits the unique index and is skipped, the same
 * claim-before-generate shape reminder_dispatches already established. */

export type RecurringFrequency = "weekly" | "monthly" | "yearly";

/** ISO 8601 week number ("YYYY-Www"), for weekly recurring expenses. */
function isoWeekKey(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = (date.getUTCDay() + 6) % 7; // Monday = 0 … Sunday = 6
  date.setUTCDate(date.getUTCDate() - dayNum + 3); // nearest Thursday
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  const week = 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The period a recurring expense occurring on `todayIso` belongs to —
 * "2026-09" for monthly, "2026-W37" for weekly, "2026" for yearly. Stable
 * across a catch-up run: the same period key is produced whether the cron
 * reaches this recurring expense on its due day or a few days late. */
export function periodKeyFor(frequency: RecurringFrequency, todayIso: string): string {
  if (frequency === "monthly") return todayIso.slice(0, 7);
  if (frequency === "yearly") return todayIso.slice(0, 4);
  return isoWeekKey(todayIso);
}

/** Whether `todayIso` falls inside a recurring expense's active window —
 * on/after its start date and, if it has one, on/before its end date. */
export function isWithinRecurringWindow(
  r: { start_date: string; end_date: string | null },
  todayIso: string,
): boolean {
  if (todayIso < r.start_date) return false;
  if (r.end_date && todayIso > r.end_date) return false;
  return true;
}
