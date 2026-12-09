import { addDaysToIsoDate, addMonthsToIsoDate } from "@/core/dates/add-days";

export type ScheduleSlot = {
  key: string;
  weekday: number;
  start_date: string | null;
  end_date: string | null;
  start_time: string;
  end_time: string;
};
export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function weekday(date: string) {
  return new Date(date + "T00:00:00Z").getUTCDay() || 7;
}

export function calendarDates(month: string) {
  const first = addDaysToIsoDate(month, 1 - weekday(month));
  const last = addDaysToIsoDate(addMonthsToIsoDate(month, 1), -1);
  const count = Number(last.slice(-2)) + weekday(month) - 1;
  return Array.from({ length: Math.ceil(count / 7) * 7 }, (_, index) => addDaysToIsoDate(first, index));
}

export function occurs(slot: ScheduleSlot, date: string) {
  return weekday(date) === slot.weekday && (!slot.start_date || date >= slot.start_date)
    && (!slot.end_date || date <= slot.end_date);
}

export function overlaps(a: ScheduleSlot, b: ScheduleSlot) {
  return a.weekday === b.weekday && a.start_time < b.end_time && b.start_time < a.end_time
    && !(a.end_date && b.start_date && a.end_date < b.start_date)
    && !(b.end_date && a.start_date && b.end_date < a.start_date);
}

export function displayTime(value: string) {
  const [hour, minute] = value.split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "AM" : "PM"}`;
}
