/**
 * Attendance calendar rules — pure, no Supabase, so every rule is testable
 * (`npm run test:smart-access`). The server action runs this server-side;
 * components only render its output.
 *
 * A day is classified in this order:
 *   future         after today in the gym's timezone.
 *   present        at least one check-in that day, on a day the member held a
 *                  valid membership.
 *   today          today, eligible, no check-in yet. Never absent before the
 *                  day has ended.
 *   not_applicable no valid membership that day (before joining, a gap
 *                  between terms, after expiry, a frozen stretch). A genuine
 *                  check-in on such a day is kept and flagged, not counted.
 *   unavailable    eligible but tracking can't vouch for the day: Smart Access
 *                  wasn't running for the whole day, or the connector hasn't
 *                  confirmed it sent everything up to the day's end.
 *   absent         eligible, finished, fully tracked, no check-in.
 *
 * Membership eligibility uses the member's term history, not their current
 * status. Cancelled and soft-deleted terms never count: a cancelled term has
 * no recorded cancellation date, and guessing one would invent absences.
 * There is no gym closure/holiday data in this schema yet; when it exists,
 * those days belong in `not_applicable`.
 */
import { startOfZonedDayUtcIso, zonedDayIso } from "@/core/dates/timezone";
import { addDaysIso, daysBetweenIso } from "@/core/membership/status";

export type AttendanceDayStatus = "present" | "absent" | "not_applicable" | "unavailable" | "today" | "future";

export type AttendanceTerm = {
  status: string;
  start_date: string;
  end_date: string;
  frozen_at?: string | null;
  deleted_at?: string | null;
};

export type AttendanceEvent = { timestamp: string; type: string };
export type TrackingPeriod = { startedAt: string; endedAt: string | null };

export type AttendanceDay = {
  date: string;
  status: AttendanceDayStatus;
  checkIns: number;
  /** A real check-in on a day with no valid membership — kept for audit. */
  visitOutsideMembership: boolean;
};

export type AttendanceStats = {
  present: number;
  absent: number;
  unavailable: number;
  /** Present ÷ (present + absent) × 100, one decimal. Null when there is no
   * eligible, reliably-tracked day to divide by. */
  percentage: number | null;
};

export type AttendanceResult = { fromIso: string; toIso: string; days: AttendanceDay[]; stats: AttendanceStats };

export const MAX_ATTENDANCE_RANGE_DAYS = 366;
const ELIGIBLE_STATUSES = new Set(["active", "frozen", "expired"]);
const PRESENCE_TYPES = new Set(["check_in", "unknown"]);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealIsoDate(value: string | null | undefined): value is string {
  if (!value || !ISO_DATE.test(value)) return false;
  return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

/** First and last day of a calendar month, as ISO dates. */
export function monthRange(year: number, month: number): { fromIso: string; toIso: string } {
  const fromIso = `${year}-${String(month).padStart(2, "0")}-01`;
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  return { fromIso, toIso: addDaysIso(next, -1) };
}

/** Normalises a requested range: malformed → the month containing today,
 * reversed → swapped, too long → capped at MAX_ATTENDANCE_RANGE_DAYS. */
export function resolveAttendanceRange(
  fromIso: string | null | undefined,
  toIso: string | null | undefined,
  todayIso: string,
): { fromIso: string; toIso: string } {
  if (!isRealIsoDate(fromIso) || !isRealIsoDate(toIso)) {
    const [year, month] = todayIso.split("-").map(Number);
    return monthRange(year, month);
  }
  let from = fromIso;
  let to = toIso;
  if (from > to) [from, to] = [to, from];
  if (daysBetweenIso(from, to) + 1 > MAX_ATTENDANCE_RANGE_DAYS) {
    to = addDaysIso(from, MAX_ATTENDANCE_RANGE_DAYS - 1);
  }
  return { fromIso: from, toIso: to };
}

/** Did the member hold a valid membership on `dateIso`? */
export function isEligibleDay(terms: AttendanceTerm[], dateIso: string): boolean {
  return terms.some((term) => {
    if (term.deleted_at || !ELIGIBLE_STATUSES.has(term.status)) return false;
    if (dateIso < term.start_date || dateIso > term.end_date) return false;
    // A currently frozen term is paused from frozen_at onward.
    if (term.status === "frozen" && term.frozen_at && dateIso >= term.frozen_at) return false;
    return true;
  });
}

/** Was tracking running for the whole of `dateIso`, and has the connector
 * confirmed it delivered everything up to the end of that day? */
export function isReliablyTracked(
  dateIso: string,
  timeZone: string,
  periods: TrackingPeriod[],
  coveredUntil: string | null,
): boolean {
  if (!coveredUntil) return false;
  const dayStart = new Date(startOfZonedDayUtcIso(dateIso, timeZone)).getTime();
  const dayEnd = new Date(startOfZonedDayUtcIso(addDaysIso(dateIso, 1), timeZone)).getTime();
  if (new Date(coveredUntil).getTime() < dayEnd) return false;
  return periods.some((period) => {
    const started = new Date(period.startedAt).getTime();
    const ended = period.endedAt ? new Date(period.endedAt).getTime() : Number.POSITIVE_INFINITY;
    return started <= dayStart && ended >= dayEnd;
  });
}

export function buildAttendance(input: {
  fromIso: string;
  toIso: string;
  todayIso: string;
  timeZone: string;
  terms: AttendanceTerm[];
  events: AttendanceEvent[];
  trackingPeriods: TrackingPeriod[];
  coveredUntil: string | null;
}): AttendanceResult {
  const { fromIso, toIso } = resolveAttendanceRange(input.fromIso, input.toIso, input.todayIso);

  // Check-ins bucketed into the gym's own calendar day, never the UTC day.
  const checkInsByDay = new Map<string, number>();
  for (const event of input.events) {
    if (!PRESENCE_TYPES.has(event.type)) continue;
    const day = zonedDayIso(event.timestamp, input.timeZone);
    checkInsByDay.set(day, (checkInsByDay.get(day) ?? 0) + 1);
  }

  const days: AttendanceDay[] = [];
  const stats: AttendanceStats = { present: 0, absent: 0, unavailable: 0, percentage: null };
  for (let date = fromIso; date <= toIso; date = addDaysIso(date, 1)) {
    const checkIns = checkInsByDay.get(date) ?? 0;
    const eligible = isEligibleDay(input.terms, date);
    let status: AttendanceDayStatus;
    if (date > input.todayIso) {
      status = "future";
    } else if (!eligible) {
      status = "not_applicable";
    } else if (checkIns > 0) {
      status = "present";
    } else if (date === input.todayIso) {
      status = "today";
    } else if (isReliablyTracked(date, input.timeZone, input.trackingPeriods, input.coveredUntil)) {
      status = "absent";
    } else {
      status = "unavailable";
    }

    if (status === "present") stats.present++;
    else if (status === "absent") stats.absent++;
    else if (status === "unavailable") stats.unavailable++;

    days.push({
      date,
      status,
      checkIns: status === "future" ? 0 : checkIns,
      visitOutsideMembership: status === "not_applicable" && checkIns > 0,
    });
  }

  const denominator = stats.present + stats.absent;
  stats.percentage = denominator === 0 ? null : Math.round((stats.present / denominator) * 1000) / 10;
  return { fromIso, toIso, days, stats };
}
