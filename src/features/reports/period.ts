import { addDaysIso, daysBetweenIso } from "@/core/membership/status";
import { todayPartsInTimeZone } from "@/core/dates/timezone";

/**
 * Report periods, resolved as *calendar dates in the gym's own timezone*.
 *
 * Everything downstream (the payment-range query, the trend buckets, the
 * previous-period comparison) works from the inclusive `[startDate,
 * endDate]` pair this module produces. Turning those dates into the UTC
 * instants a `timestamptz` column is compared against happens in exactly
 * one place — `periodInstantRange` in queries.ts — so a boundary can never
 * be computed two different ways.
 *
 * The whole module is pure and timezone-parameterised: no `new Date()`
 * inside a calculation, only the `now` handed in. That is what makes the
 * boundaries testable and what stops the app answering for yesterday
 * between midnight and 05:30 IST (the same bug class as P0.1's UTC "today").
 */

export const PERIOD_KINDS = ["month", "quarter", "year", "custom"] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

export type WeekStart = "Monday" | "Sunday";

/** How the revenue trend is bucketed. Chosen from the period's length, not
 * from its kind, so a custom range gets a sensible granularity too. */
export type Granularity = "day" | "week" | "month";

export type DateRange = {
  /** Inclusive ISO calendar date, "YYYY-MM-DD", in the gym's timezone. */
  startDate: string;
  /** Inclusive ISO calendar date, "YYYY-MM-DD", in the gym's timezone. */
  endDate: string;
};

export type ResolvedPeriod = DateRange & {
  kind: PeriodKind;
  label: string;
  granularity: Granularity;
  /** The equivalent preceding range, for period-over-period comparison.
   * Always present — a custom range compares against the same number of
   * days immediately before it. */
  previous: DateRange & { label: string };
};

/** Longest custom range accepted. Beyond ~3 years a "trend" stops being
 * readable and the row scan stops being cheap; the UI says so rather than
 * silently truncating. */
export const MAX_CUSTOM_RANGE_DAYS = 1096;

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Last calendar day of a month, from UTC arithmetic on a date-only value —
 * no timezone involved, since a month's length is the same everywhere. */
function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12) return false;
  return d >= 1 && d <= lastDayOfMonth(y, m);
}

function monthLabel(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

function quarterOf(month: number): number {
  return Math.floor((month - 1) / 3) + 1;
}

/** Human range label — "1–30 Sep 2026", or with both endpoints spelled out
 * when they fall in different months or years. */
export function formatRangeLabel(range: DateRange): string {
  const [sy, sm, sd] = range.startDate.split("-").map(Number);
  const [ey, em, ed] = range.endDate.split("-").map(Number);
  const short = (m: number) => MONTH_NAMES[m - 1].slice(0, 3);
  if (sy === ey && sm === em) return `${sd}–${ed} ${short(sm)} ${sy}`;
  if (sy === ey) return `${sd} ${short(sm)} – ${ed} ${short(em)} ${sy}`;
  return `${sd} ${short(sm)} ${sy} – ${ed} ${short(em)} ${ey}`;
}

export function granularityFor(range: DateRange): Granularity {
  const days = daysBetweenIso(range.startDate, range.endDate) + 1;
  if (days <= 45) return "day";
  if (days <= 190) return "week";
  return "month";
}

export function rangeLengthDays(range: DateRange): number {
  return daysBetweenIso(range.startDate, range.endDate) + 1;
}

/**
 * Resolves the selector's choice into concrete dates.
 *
 * `custom` falls back to the current month when the supplied dates are
 * missing or malformed, and swaps a reversed pair rather than producing an
 * empty range — a date picker can hand back either, and neither should be
 * an error page.
 */
export function resolvePeriod(
  kind: PeriodKind,
  timeZone: string,
  options: { start?: string | null; end?: string | null; now?: Date } = {},
): ResolvedPeriod {
  const { year, month, day } = todayPartsInTimeZone(timeZone, options.now ?? new Date());

  if (kind === "month") {
    const range = { startDate: isoDate(year, month, 1), endDate: isoDate(year, month, day) };
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    return {
      kind,
      ...range,
      label: monthLabel(year, month),
      granularity: granularityFor(range),
      previous: {
        startDate: isoDate(prevYear, prevMonth, 1),
        endDate: isoDate(prevYear, prevMonth, lastDayOfMonth(prevYear, prevMonth)),
        label: monthLabel(prevYear, prevMonth),
      },
    };
  }

  if (kind === "quarter") {
    const q = quarterOf(month);
    const firstMonth = (q - 1) * 3 + 1;
    const range = { startDate: isoDate(year, firstMonth, 1), endDate: isoDate(year, month, day) };
    const prevQ = q === 1 ? 4 : q - 1;
    const prevYear = q === 1 ? year - 1 : year;
    const prevFirst = (prevQ - 1) * 3 + 1;
    const prevLast = prevFirst + 2;
    return {
      kind,
      ...range,
      label: `Q${q} ${year}`,
      granularity: granularityFor(range),
      previous: {
        startDate: isoDate(prevYear, prevFirst, 1),
        endDate: isoDate(prevYear, prevLast, lastDayOfMonth(prevYear, prevLast)),
        label: `Q${prevQ} ${prevYear}`,
      },
    };
  }

  if (kind === "year") {
    const range = { startDate: isoDate(year, 1, 1), endDate: isoDate(year, month, day) };
    return {
      kind,
      ...range,
      label: `${year}`,
      granularity: granularityFor(range),
      previous: {
        startDate: isoDate(year - 1, 1, 1),
        endDate: isoDate(year - 1, 12, 31),
        label: `${year - 1}`,
      },
    };
  }

  let start = options.start && isValidIsoDate(options.start) ? options.start : null;
  let end = options.end && isValidIsoDate(options.end) ? options.end : null;
  if (!start || !end) {
    // Nothing usable supplied — behave as "current month" rather than
    // erroring, so a hand-edited URL degrades to the default view.
    return resolvePeriod("month", timeZone, options);
  }
  if (start > end) [start, end] = [end, start];
  if (rangeLengthDays({ startDate: start, endDate: end }) > MAX_CUSTOM_RANGE_DAYS) {
    start = addDaysIso(end, -(MAX_CUSTOM_RANGE_DAYS - 1));
  }

  const range = { startDate: start, endDate: end };
  const length = rangeLengthDays(range);
  const prevEnd = addDaysIso(start, -1);
  const prevStart = addDaysIso(prevEnd, -(length - 1));
  const previous = { startDate: prevStart, endDate: prevEnd };

  return {
    kind: "custom",
    ...range,
    label: formatRangeLabel(range),
    granularity: granularityFor(range),
    previous: { ...previous, label: formatRangeLabel(previous) },
  };
}

/** The bucket an ISO calendar date belongs to, at the given granularity.
 * Day buckets are the date itself; week buckets are the week's first day
 * (respecting the gym's `week_start` setting); month buckets are the 1st. */
export function bucketKeyFor(
  isoDay: string,
  granularity: Granularity,
  weekStart: WeekStart,
): string {
  if (granularity === "day") return isoDay;
  if (granularity === "month") return `${isoDay.slice(0, 7)}-01`;
  // Date-only arithmetic through UTC: no timezone shift is possible because
  // both ends are constructed at midnight UTC.
  const dow = new Date(`${isoDay}T00:00:00.000Z`).getUTCDay(); // 0 = Sunday
  const offset = weekStart === "Monday" ? (dow + 6) % 7 : dow;
  return addDaysIso(isoDay, -offset);
}

/** Every bucket key in a range, in order — including buckets with no
 * payments, so the trend line has a real gap-free x-axis instead of
 * skipping quiet days. */
export function bucketKeysFor(
  range: DateRange,
  granularity: Granularity,
  weekStart: WeekStart,
): string[] {
  const keys: string[] = [];
  let cursor = bucketKeyFor(range.startDate, granularity, weekStart);
  const lastKey = bucketKeyFor(range.endDate, granularity, weekStart);
  let guard = 0;
  while (cursor <= lastKey && guard++ < 4000) {
    keys.push(cursor);
    if (granularity === "day") cursor = addDaysIso(cursor, 1);
    else if (granularity === "week") cursor = addDaysIso(cursor, 7);
    else {
      const [y, m] = cursor.split("-").map(Number);
      cursor = m === 12 ? isoDate(y + 1, 1, 1) : isoDate(y, m + 1, 1);
    }
  }
  return keys;
}

/** Axis/tooltip label for a bucket. Weeks read as a range so "week of" is
 * unambiguous; months read as "Sep 2026". */
export function bucketLabel(
  key: string,
  granularity: Granularity,
  range?: DateRange,
): string {
  const [y, m, d] = key.split("-").map(Number);
  const short = MONTH_NAMES[m - 1].slice(0, 3);
  if (granularity === "day") return `${d} ${short}`;
  if (granularity === "month") return `${short} ${y}`;
  const endKey = addDaysIso(key, 6);
  const clampedEnd = range && endKey > range.endDate ? range.endDate : endKey;
  const clampedStart = range && key < range.startDate ? range.startDate : key;
  const [, sm, sd] = clampedStart.split("-").map(Number);
  const [, em, ed] = clampedEnd.split("-").map(Number);
  return sm === em
    ? `${sd}–${ed} ${MONTH_NAMES[em - 1].slice(0, 3)}`
    : `${sd} ${MONTH_NAMES[sm - 1].slice(0, 3)} – ${ed} ${MONTH_NAMES[em - 1].slice(0, 3)}`;
}

/** Full date label for a bucket, for tooltips and the PDF. */
export function bucketFullLabel(
  key: string,
  granularity: Granularity,
  range?: DateRange,
): string {
  const [y, m, d] = key.split("-").map(Number);
  if (granularity === "day") return `${d} ${MONTH_NAMES[m - 1]} ${y}`;
  if (granularity === "month") return monthLabel(y, m);
  return `Week of ${bucketLabel(key, "week", range)} ${y}`;
}
