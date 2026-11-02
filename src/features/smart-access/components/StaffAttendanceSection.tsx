"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { DatePicker } from "@/components/DatePicker";
import { SegmentedControl } from "@/components/SegmentedControl";
import { StaffAttendanceCalendar } from "./StaffAttendanceCalendar";
import { getStaffAttendanceDay } from "../actions";
import type { StaffDayPunches } from "../queries";

type Person = { id: string; name: string; role: string; isSelf?: boolean };

function timeLabel(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone });
}

/** Who was in on a day, and when. First check-in and last punch only: staff
 * can punch many times, and the owner needs the span of the day, not the
 * stream. The owner sees everyone; anyone else only themselves (RLS). */
export function StaffAttendanceSection({
  todayIso,
  timeZone,
  people,
  initial,
  weekStart = "Monday",
  isOwner = false,
}: {
  todayIso: string;
  timeZone: string;
  people: Person[];
  initial: StaffDayPunches[];
  weekStart?: "Monday" | "Sunday";
  /** The owner can open anyone's calendar; everyone else only their own. */
  isOwner?: boolean;
}) {
  const [view, setView] = useState<"day" | "calendar">("day");
  const [day, setDay] = useState(todayIso);
  const [punches, setPunches] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const skipFirst = useRef(true);
  const requestId = useRef(0);

  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    const id = ++requestId.current;
    startLoading(async () => {
      const result = await getStaffAttendanceDay(day);
      if (id !== requestId.current) return;
      if (result.error) {
        setError(result.error);
        return;
      }
      setError(null);
      setPunches(result.people ?? []);
    });
  }, [day]);

  const byStaff = new Map(punches.map((p) => [p.staffMembershipId, p.punches]));
  const rows = people
    .map((person) => {
      const list = byStaff.get(person.id) ?? [];
      const firstIn = list.find((p) => p.type !== "check_out");
      const last = list.length > 0 ? list[list.length - 1] : null;
      return { person, firstIn, last, any: list.length > 0 };
    })
    .filter((row) => row.any);

  return (
    <section className="flex flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-ink pb-4">
        <div className="flex items-baseline gap-2.5">
          <h2 className="font-display text-[18px] tracking-[-0.01em] md:text-[20px]">Staff attendance</h2>
          <span className="text-[13px] text-mute2">{rows.length} in</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            aria-label="Staff attendance view"
            value={view}
            onChange={(next) => setView(next === "calendar" ? "calendar" : "day")}
            options={[
              { value: "day", label: "Day" },
              { value: "calendar", label: "Calendar" },
            ]}
            className="sm:min-w-[200px]"
          />
          {view === "day" ? (
            <div className="w-[170px]">
              <DatePicker value={day} onChange={(d) => d && setDay(d)} max={todayIso} today={todayIso} size="field" align="right" ariaLabel="Choose a day" />
            </div>
          ) : null}
        </div>
      </div>
      {view === "calendar" ? (
        <StaffAttendanceCalendar
          people={(isOwner ? people : people.filter((p) => p.isSelf)).map(({ id, name, role }) => ({ id, name, role }))}
          todayIso={todayIso}
          weekStart={weekStart}
        />
      ) : null}
      {view === "day" && error ? <p className="py-3 text-[12px] font-medium text-accent">{error}</p> : null}
      <div className={`${view === "day" ? "flex" : "hidden"} flex-col transition-opacity ${loading ? "opacity-50" : ""}`} aria-busy={loading}>
        {rows.length === 0 ? (
          <p className="border-b border-line py-5 text-[13.5px] text-mute">No check-ins recorded for this day.</p>
        ) : (
          rows.map(({ person, firstIn, last }) => (
            <div key={person.id} className="flex items-center justify-between gap-4 border-b border-line py-4">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[15px] font-bold">{person.name}</span>
                <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-mute">{person.role}</span>
              </span>
              <span className="flex-shrink-0 text-right text-[13.5px] tabular-nums">
                <span className="font-bold">{firstIn ? timeLabel(firstIn.at, timeZone) : "—"}</span>
                {last && last !== firstIn ? <span className="text-mute"> → {timeLabel(last.at, timeZone)}</span> : null}
              </span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
