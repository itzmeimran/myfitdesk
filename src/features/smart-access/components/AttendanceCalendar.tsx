"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarIcon, ChevronIcon, NextPageIcon, PrevPageIcon } from "@/core/ui/icons";
import { SkelBlock } from "@/features/dashboard/components/Skeleton";
import { monthRange, type AttendanceDay, type AttendanceDayStatus, type AttendanceResult } from "../attendance-calendar";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** How far back the month picker reaches. Attendance only exists for the past. */
const YEARS_BACK = 5;

/** Colour plus words, never colour alone: every cell also carries an
 * aria-label and tooltip. `not_applicable` (before joining, between terms,
 * after expiry) and `future` read as disabled — no fill, no border. */
const STATUS_STYLE: Record<AttendanceDayStatus, { cell: string; label: string }> = {
  present: { cell: "border-[#2f6b3f] bg-[#e1eed9] text-[#2f6b3f] font-bold", label: "Present" },
  absent: { cell: "border-accent bg-accent/10 text-accent font-bold", label: "Absent" },
  today: { cell: "border-transparent text-ink font-bold", label: "Today — day not finished" },
  unavailable: {
    cell: "border-line bg-sand text-mute2 [background-image:repeating-linear-gradient(135deg,transparent_0_4px,rgba(27,21,18,0.06)_4px_5px)]",
    label: "Attendance data unavailable",
  },
  not_applicable: { cell: "border-transparent text-faint", label: "No active membership" },
  future: { cell: "border-transparent text-faint", label: "Upcoming" },
};

type StatusStyles = Record<AttendanceDayStatus, { cell: string; label: string }>;

/** A team member has no membership and no roster, so a finished day without a punch is "no punch recorded", not
 * "absent": it may be a weekly off or leave, which MyFitDesk does not record. It is drawn neutral, not red. */
const STAFF_STATUS_STYLE: StatusStyles = {
  ...STATUS_STYLE,
  present: { ...STATUS_STYLE.present, label: "Punched in" },
  absent: { cell: "border-line bg-sand text-mute font-bold", label: "No punch recorded" },
  not_applicable: { cell: "border-transparent text-faint", label: "Before they were added" },
};

function dayLabel(day: AttendanceDay, styles: StatusStyles, subject: "member" | "staff"): string {
  const date = new Date(`${day.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const extra =
    day.status === "present" && day.checkIns > 1
      ? subject === "staff" ? ` (${day.checkIns} punches)` : ` (${day.checkIns} check-ins)`
      : day.visitOutsideMembership && subject === "member"
        ? " — checked in without an active membership"
        : "";
  return `${date}: ${styles[day.status].label}${extra}`;
}

export type AttendanceMonth = { year: number; month: number };

/**
 * The one attendance calendar. A month at a time: previous / next arrows, a
 * month name that opens a month-and-year picker, the day grid, and a
 * Present / Absent / Attendance % summary beside it (below it on a phone).
 *
 * It only renders. The caller owns the data and tells it which month is
 * showing, so any screen that tracks attendance can reuse it with its own
 * loader (today: a member's profile).
 */
export function AttendanceCalendar({
  month,
  onMonthChange,
  result,
  todayIso,
  weekStart,
  loading = false,
  error = null,
  subject = "member",
}: {
  /** Who it is for. A team member's calendar says "no punch" instead of "absent" and shows no percentage. */
  subject?: "member" | "staff";
  month: AttendanceMonth;
  onMonthChange: (next: AttendanceMonth) => void;
  /** The month's classified days. Null while the first load is in flight. */
  result: AttendanceResult | null;
  todayIso: string;
  weekStart: "Monday" | "Sunday";
  loading?: boolean;
  error?: string | null;
}) {
  const styles = subject === "staff" ? STAFF_STATUS_STYLE : STATUS_STYLE;
  const [todayYear, todayMonth] = todayIso.split("-").map(Number);
  const todayIndex = todayYear * 12 + (todayMonth - 1);
  const monthIndex = month.year * 12 + (month.month - 1);
  const atCurrentMonth = monthIndex >= todayIndex;
  const [picking, setPicking] = useState(false);
  const [pickerYear, setPickerYear] = useState(month.year);
  const pickerRef = useRef<HTMLDivElement>(null);

  const go = (index: number) => {
    // Never step into the future.
    const clamped = Math.min(index, todayIndex);
    onMonthChange({ year: Math.floor(clamped / 12), month: (clamped % 12) + 1 });
  };

  const openPicker = () => {
    setPickerYear(month.year);
    setPicking((v) => !v);
  };

  // Escape closes the picker, and so does a click outside it.
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicking(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!pickerRef.current?.contains(e.target as Node)) setPicking(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [picking]);

  const days = new Map((result?.days ?? []).map((d) => [d.date, d]));
  const { fromIso, toIso } = monthRange(month.year, month.month);
  const firstWeekday = new Date(`${fromIso}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const offset = weekStart === "Monday" ? (firstWeekday + 6) % 7 : firstWeekday;
  const lastDay = Number(toIso.slice(8, 10));
  const headers = weekStart === "Monday" ? ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] : ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const cells: (string | null)[] = [...Array(offset).fill(null)];
  for (let d = 1; d <= lastDay; d++) cells.push(`${fromIso.slice(0, 8)}${String(d).padStart(2, "0")}`);

  const stats = result?.stats;
  const tracked = stats ? stats.present + stats.absent : 0;
  const hasUnavailable = (stats?.unavailable ?? 0) > 0;
  const legend: AttendanceDayStatus[] = ["present", "absent", "today", ...(hasUnavailable ? (["unavailable"] as const) : [])];

  const navBtn =
    "flex h-11 w-11 flex-none items-center justify-center text-ink transition-colors hover:bg-sand disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink";

  return (
    <div className="grid gap-6 border-[1.5px] border-line bg-paper p-4 sm:p-6 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:gap-0 md:p-7">
      <div className="relative flex min-w-0 flex-col md:pr-7">
        <div className="flex items-stretch border-[1.5px] border-line">
          <button type="button" className={navBtn} aria-label="Previous month" onClick={() => go(monthIndex - 1)} disabled={month.year * 12 + month.month - 1 <= (todayYear - YEARS_BACK) * 12}>
            <PrevPageIcon size={16} aria-hidden />
          </button>
          <button
            type="button"
            onClick={openPicker}
            aria-haspopup="dialog"
            aria-expanded={picking}
            className="flex min-w-0 flex-1 items-center justify-center gap-2 border-x-[1.5px] border-line px-2 text-[15px] font-bold text-ink transition-colors hover:bg-sand focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
          >
            <CalendarIcon size={16} aria-hidden className="flex-none" />
            <span className="truncate">
              {MONTHS[month.month - 1]} {month.year}
            </span>
            <ChevronIcon size={14} aria-hidden className={`flex-none text-mute transition-transform ${picking ? "rotate-180" : ""}`} />
          </button>
          <button type="button" className={navBtn} aria-label="Next month" onClick={() => go(monthIndex + 1)} disabled={atCurrentMonth}>
            <NextPageIcon size={16} aria-hidden />
          </button>
        </div>

        {picking ? (
          <div
            ref={pickerRef}
            role="dialog"
            aria-label="Choose a month"
            className="absolute inset-x-0 top-[calc(2.75rem+4px)] z-20 border-[1.5px] border-ink bg-paper p-3 shadow-[4px_4px_0_0_rgba(27,21,18,0.12)] md:right-7"
          >
            <div className="mb-2 flex items-center justify-between">
              <button
                type="button"
                aria-label="Previous year"
                disabled={pickerYear <= todayYear - YEARS_BACK}
                onClick={() => setPickerYear((y) => y - 1)}
                className="flex h-10 w-10 items-center justify-center text-ink hover:bg-sand disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent"
              >
                <PrevPageIcon size={16} aria-hidden />
              </button>
              <span className="text-[14px] font-bold tabular-nums">{pickerYear}</span>
              <button
                type="button"
                aria-label="Next year"
                disabled={pickerYear >= todayYear}
                onClick={() => setPickerYear((y) => y + 1)}
                className="flex h-10 w-10 items-center justify-center text-ink hover:bg-sand disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent"
              >
                <NextPageIcon size={16} aria-hidden />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {MONTHS.map((name, i) => {
                const index = pickerYear * 12 + i;
                const selected = pickerYear === month.year && i + 1 === month.month;
                const future = index > todayIndex;
                return (
                  <button
                    key={name}
                    type="button"
                    disabled={future}
                    aria-pressed={selected}
                    onClick={() => {
                      setPicking(false);
                      onMonthChange({ year: pickerYear, month: i + 1 });
                    }}
                    className={`h-11 text-[13px] font-bold transition-colors disabled:cursor-not-allowed disabled:font-normal disabled:text-faint ${
                      selected ? "bg-ink text-paper" : "text-ink hover:bg-sand disabled:hover:bg-transparent"
                    }`}
                  >
                    {name.slice(0, 3)}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="mt-3 grid grid-cols-7 border-b border-line pb-2">
          {headers.map((h, i) => (
            <span key={`h${i}`} className="text-center text-[10px] font-bold uppercase tracking-[0.1em] text-mute sm:text-[12px]">
              {h}
            </span>
          ))}
        </div>

        <div className={`mt-3 transition-opacity ${loading ? "opacity-50" : ""}`} aria-busy={loading}>
          {result ? (
            <div role="grid" aria-label={`${MONTHS[month.month - 1]} ${month.year}`} className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {cells.map((date, i) => {
                if (!date) return <span key={`e${i}`} aria-hidden />;
                const day = days.get(date);
                const n = Number(date.slice(8));
                const status: AttendanceDayStatus = day?.status ?? "future";
                const label = day ? dayLabel(day, styles, subject) : undefined;
                return (
                  <span
                    key={date}
                    role="gridcell"
                    aria-label={label}
                    aria-disabled={status === "not_applicable" || status === "future" ? true : undefined}
                    title={label}
                    className={`relative flex aspect-square min-h-[34px] items-center justify-center border-[1.5px] text-[13px] tabular-nums sm:text-[15px] ${styles[status].cell} ${
                      date === todayIso ? "!border-ink" : ""
                    }`}
                  >
                    {n}
                    {day?.visitOutsideMembership && subject === "member" ? <span aria-hidden className="absolute bottom-1 h-1 w-1 rounded-full bg-positive" /> : null}
                  </span>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {Array.from({ length: 35 }, (_, i) => (
                <SkelBlock key={i} className="aspect-square" />
              ))}
            </div>
          )}
        </div>

        {error ? <p className="mt-3 border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{error}</p> : null}

        <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5" aria-label="Legend">
          {legend.map((status) => (
            <li key={status} className="flex items-center gap-1.5 text-[12px] text-mute">
              <span aria-hidden className={`h-3 w-3 border-[1.5px] ${styles[status].cell} ${status === "today" ? "!border-ink" : ""}`} />
              {status === "today" ? "Today" : styles[status].label.replace("Attendance data unavailable", "No data")}
            </li>
          ))}
        </ul>
      </div>

      <div className="grid grid-cols-3 gap-3 border-t border-line pt-5 md:flex md:flex-col md:justify-center md:gap-0 md:border-l md:border-t-0 md:pl-7 md:pt-0" aria-live="polite">
        {subject === "staff" ? (
          <>
            <Stat label="Days present" value={stats ? String(stats.present) : "—"} tone="text-[#2f6b3f]" />
            <Stat label="No punch" value={stats ? String(stats.absent) : "—"} tone="text-mute" />
            <Stat
              label="Days counted"
              value={stats ? String(tracked) : "—"}
              tone="text-ink"
              note={stats ? "Days off aren't recorded, so no percentage is shown." : undefined}
              extra={hasUnavailable ? `${stats!.unavailable} ${stats!.unavailable === 1 ? "day" : "days"} without data not counted` : undefined}
            />
          </>
        ) : (
          <>
            <Stat label="Present" value={stats ? String(stats.present) : "—"} tone="text-[#2f6b3f]" />
            <Stat label="Absent" value={stats ? String(stats.absent) : "—"} tone="text-accent" />
            <Stat
              label="Attendance"
              value={stats && stats.percentage !== null ? `${Math.round(stats.percentage)}%` : "—"}
              tone="text-ink"
              note={stats ? (tracked > 0 ? `${stats.present} of ${tracked} tracked ${tracked === 1 ? "day" : "days"}` : "No tracked days yet") : undefined}
              extra={hasUnavailable ? `${stats!.unavailable} ${stats!.unavailable === 1 ? "day" : "days"} without data not counted` : undefined}
            />
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, tone, note, extra }: { label: string; value: string; tone: string; note?: string; extra?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 md:border-b md:border-line md:py-4 md:first:pt-0 md:last:border-b-0 md:last:pb-0">
      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute md:text-[11px]">{label}</span>
      <span className={`font-display text-[28px] leading-none md:text-[34px] ${tone}`}>{value}</span>
      {note ? <span className="text-[11px] text-mute md:text-[13px]">{note}</span> : null}
      {extra ? <span className="text-[11px] text-mute2">{extra}</span> : null}
    </div>
  );
}
