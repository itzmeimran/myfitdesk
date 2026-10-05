import { startOfZonedDayUtcIso, zonedDayIso } from "@/core/dates/timezone";
import { addDaysIso } from "@/core/membership/status";

export type HistoryRecord = "messages" | "credits" | "purchases";
export type HistoryPeriod = "today" | "date" | "this_month" | "last_month" | "custom";
export type HistoryPeriodParams = {
  record?: string;
  period?: string;
  date?: string;
  from?: string;
  to?: string;
};

function isIsoDate(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === value;
}

/** Calendar ranges have inclusive display dates and an exclusive UTC end. */
export function resolveHistoryPeriod(params: HistoryPeriodParams, timeZone: string, now = new Date()) {
  const today = zonedDayIso(now, timeZone);
  const record: HistoryRecord = params.record === "credits" || params.record === "purchases" ? params.record : "messages";
  const periods: HistoryPeriod[] = ["today", "date", "this_month", "last_month", "custom"];
  const period: HistoryPeriod = periods.includes(params.period as HistoryPeriod)
    ? params.period as HistoryPeriod
    : params.date ? "date" : record === "messages" ? "today" : "this_month";
  const date = isIsoDate(params.date) && params.date <= today ? params.date : today;
  const monthStart = `${today.slice(0, 7)}-01`;
  let from = today;
  let to = today;
  if (period === "date") from = to = date;
  if (period === "this_month") from = monthStart;
  if (period === "last_month") {
    to = addDaysIso(monthStart, -1);
    from = `${to.slice(0, 7)}-01`;
  }
  if (period === "custom") {
    from = isIsoDate(params.from) && params.from <= today ? params.from : monthStart;
    to = isIsoDate(params.to) && params.to <= today ? params.to : today;
    if (from > to) [from, to] = [to, from];
  }
  const format = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" })
    .format(new Date(`${value}T12:00:00Z`));
  return {
    record, period, today, date, from, to,
    label: from === to ? format(from) : `${format(from)} – ${format(to)}`,
    fromInstant: startOfZonedDayUtcIso(from, timeZone),
    toInstant: startOfZonedDayUtcIso(addDaysIso(to, 1), timeZone),
  };
}
