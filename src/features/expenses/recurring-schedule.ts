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

/** The next date this recurring expense is due to generate an expense, as an
 * ISO date — the first occurrence on or after `todayIso`, stepping from
 * `start_date` by the frequency. Returns null once the schedule has ended.
 *
 * Derived rather than stored: `recurring_expenses` has no "next run" column,
 * and adding one would mean a second source of truth for something the cron
 * already decides from `start_date` + `frequency` on every run. */
export function nextChargeIso(
  r: { frequency: RecurringFrequency; start_date: string; end_date: string | null },
  todayIso: string,
): string | null {
  if (todayIso <= r.start_date) {
    return r.end_date && r.start_date > r.end_date ? null : r.start_date;
  }

  const [sy, sm, sd] = r.start_date.split("-").map(Number);
  const cursor = new Date(Date.UTC(sy, sm - 1, sd));
  const today = new Date(`${todayIso}T00:00:00Z`);
  // Bounded: at most ~5 years of weekly steps, so a very old start date can
  // never spin here.
  for (let i = 0; i < 300 && cursor.getTime() < today.getTime(); i += 1) {
    if (r.frequency === "weekly") cursor.setUTCDate(cursor.getUTCDate() + 7);
    else if (r.frequency === "monthly") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
  }
  const iso = cursor.toISOString().slice(0, 10);
  if (iso < todayIso) return null;
  if (r.end_date && iso > r.end_date) return null;
  return iso;
}
