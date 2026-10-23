"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { SectionHeading } from "@/components/SectionHeading";
import { getMemberAttendance } from "../actions";
import { monthRange, type AttendanceResult } from "../attendance-calendar";
import { AttendanceCalendar, type AttendanceMonth } from "./AttendanceCalendar";

/** A member's attendance: the shared calendar, loading one month at a time. */
export function AttendanceSection({
  memberId,
  todayIso,
  weekStart,
  initial,
}: {
  memberId: string;
  todayIso: string;
  weekStart: "Monday" | "Sunday";
  /** Server-rendered current month, so the calendar paints without a spinner. */
  initial: AttendanceResult | null;
}) {
  const [todayYear, todayMonth] = todayIso.split("-").map(Number);
  const [month, setMonth] = useState<AttendanceMonth>({ year: todayYear, month: todayMonth });
  const [result, setResult] = useState<AttendanceResult | null>(initial);
  const [error, setError] = useState<string | null>(initial ? null : "Couldn't load attendance.");
  const [loading, startLoading] = useTransition();
  const requestId = useRef(0);
  const skipFirst = useRef(Boolean(initial));

  const load = useCallback(
    (year: number, m: number) => {
      const id = ++requestId.current;
      const { fromIso, toIso } = monthRange(year, m);
      startLoading(async () => {
        const response = await getMemberAttendance(memberId, fromIso, toIso);
        if (id !== requestId.current) return; // a newer request superseded this one
        if (response.error || !response.attendance) {
          setError(response.error ?? "Couldn't load attendance.");
          return;
        }
        setError(null);
        setResult(response.attendance);
      });
    },
    [memberId],
  );

  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    load(month.year, month.month);
  }, [month, load]);

  // Only show days for the month on screen: while the next month loads, the
  // previous month's result would otherwise be drawn under the new heading.
  const { fromIso } = monthRange(month.year, month.month);
  const current = result && result.fromIso === fromIso ? result : null;

  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading label="Attendance" />
      <AttendanceCalendar
        month={month}
        onMonthChange={setMonth}
        result={current}
        todayIso={todayIso}
        weekStart={weekStart}
        loading={loading}
        error={error}
      />
    </div>
  );
}
