"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Select } from "@/components/Select";
import { createClient } from "@/core/db/browser-client";
import { getStaffAttendance } from "../actions";
import { monthRange, type AttendanceResult } from "../attendance-calendar";
import { AttendanceCalendar, type AttendanceMonth } from "./AttendanceCalendar";

export type StaffCalendarPerson = { id: string; name: string; role: string };

/**
 * One team member's month: the same calendar a member's profile uses, loading a month at a time for the person
 * chosen. The owner chooses anyone; everyone else is offered only themselves (the database enforces it too).
 * Realtime refreshes the selected person's current month as soon as a punch is stored. A quiet
 * 30-second refresh remains as a fallback for a lost socket event.
 */
export function StaffAttendanceCalendar({
  people,
  todayIso,
  weekStart,
}: {
  people: StaffCalendarPerson[];
  todayIso: string;
  weekStart: "Monday" | "Sunday";
}) {
  const [personId, setPersonId] = useState(people[0]?.id ?? "");
  const [todayYear, todayMonth] = todayIso.split("-").map(Number);
  const [month, setMonth] = useState<AttendanceMonth>({ year: todayYear, month: todayMonth });
  const [result, setResult] = useState<AttendanceResult | null>(null);
  const [currentTodayIso, setCurrentTodayIso] = useState(todayIso);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const requestId = useRef(0);

  const load = useCallback(
    (id: string, year: number, m: number, showLoading = true) => {
      if (!id) return;
      const ticket = ++requestId.current;
      const { fromIso, toIso } = monthRange(year, m);
      const run = async () => {
        const response = await getStaffAttendance(id, fromIso, toIso);
        if (ticket !== requestId.current) return; // a newer request superseded this one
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
    [],
  );

  useEffect(() => {
    load(personId, month.year, month.month);
  }, [personId, month, load]);

  useEffect(() => {
    if (!personId) return;
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;

    const refreshCurrentMonth = () => {
      if (cancelled || document.visibilityState !== "visible") return;
      const [year, monthNumber] = currentTodayIso.split("-").map(Number);
      if (month.year !== year || month.month !== monthNumber) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => load(personId, month.year, month.month, false), 150);
    };

    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase.channel(`rt:staff-attendance:${personId}`)
        .on("postgres_changes", {
          event: "INSERT",
          schema: "public",
          table: "staff_attendance_events",
          filter: `staff_membership_id=eq.${personId}`,
        }, refreshCurrentMonth)
        .subscribe();
    }).catch(() => {});

    return () => {
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [personId, month.year, month.month, currentTodayIso, load]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      const [year, monthNumber] = currentTodayIso.split("-").map(Number);
      if (month.year === year && month.month === monthNumber) load(personId, month.year, month.month, false);
    };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [personId, month.year, month.month, currentTodayIso, load]);

  // While another month or person is loading, never draw the previous result under the new heading.
  const { fromIso } = monthRange(month.year, month.month);
  const current = result && result.fromIso === fromIso ? result : null;

  if (people.length === 0) {
    return <p className="border-b border-line py-5 text-[13.5px] text-mute">No team members to show.</p>;
  }

  return (
    <div className="flex flex-col gap-3 pt-4">
      {people.length > 1 ? (
        <div className="max-w-xs">
          <Select
            aria-label="Team member"
            value={personId}
            onChange={(next) => {
              setResult(null);
              setPersonId(next);
            }}
            options={people.map((p) => ({ value: p.id, label: `${p.name} · ${p.role}` }))}
          />
        </div>
      ) : null}
      <AttendanceCalendar
        subject="staff"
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
