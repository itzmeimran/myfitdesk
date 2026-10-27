"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { SectionHeading } from "@/components/SectionHeading";
import { createClient } from "@/core/db/browser-client";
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
  const [currentTodayIso, setCurrentTodayIso] = useState(todayIso);
  const [error, setError] = useState<string | null>(initial ? null : "Couldn't load attendance.");
  const [loading, startLoading] = useTransition();
  const requestId = useRef(0);
  const skipFirst = useRef(Boolean(initial));

  const load = useCallback(
    (year: number, m: number, showLoading = true) => {
      const id = ++requestId.current;
      const { fromIso, toIso } = monthRange(year, m);
      const run = async () => {
        const response = await getMemberAttendance(memberId, fromIso, toIso);
        if (id !== requestId.current) return; // a newer request superseded this one
        if (response.error || !response.attendance) {
          if (showLoading) setError(response.error ?? "Couldn't load attendance.");
          return;
        }
        setError(null);
        setResult(response.attendance);
        if (response.todayIso) setCurrentTodayIso(response.todayIso);
      };
      if (showLoading) startLoading(run);
      else void run();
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

  // Device punches enter member_attendance_events within seconds. One RLS-scoped
  // notification refreshes this calendar; a quiet 30-second fallback covers lost sockets.
  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const refreshCurrent = () => {
      if (document.visibilityState !== "visible") return;
      const [year, monthNumber] = currentTodayIso.split("-").map(Number);
      if (month.year === year && month.month === monthNumber) load(month.year, month.month, false);
    };
    const onPunch = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(refreshCurrent, 400);
    };
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase.channel(`rt:member-attendance:${memberId}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "member_attendance_events", filter: `member_id=eq.${memberId}` }, onPunch)
        .subscribe();
    }).catch(() => {});
    const timer = setInterval(refreshCurrent, 30_000);
    document.addEventListener("visibilitychange", refreshCurrent);
    return () => {
      cancelled = true;
      clearInterval(timer);
      if (debounce) clearTimeout(debounce);
      document.removeEventListener("visibilitychange", refreshCurrent);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [memberId, month.year, month.month, currentTodayIso, load]);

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
        todayIso={currentTodayIso}
        weekStart={weekStart}
        loading={loading}
        error={error}
      />
    </div>
  );
}
