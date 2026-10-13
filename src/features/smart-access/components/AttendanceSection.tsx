"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { SectionHeading } from "@/components/SectionHeading";
import { IconButton } from "@/components/IconButton";
import { Select } from "@/components/Select";
import { DatePicker, type DateRange } from "@/components/DatePicker";
import { Button } from "@/components/Button";
import { Sheet } from "@/components/Sheet";
import { SkelBlock } from "@/features/dashboard/components/Skeleton";
import { CalendarIcon, NextPageIcon, PrevPageIcon, RefreshIcon } from "@/core/ui/icons";
import { getMemberAttendance } from "../actions";
import { monthRange, type AttendanceDay, type AttendanceDayStatus, type AttendanceResult } from "../attendance-calendar";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Colour + words, never colour alone (each cell also carries an aria-label
 * and tooltip). Rust is the app's own --accent token. */
const STATUS_STYLE: Record<AttendanceDayStatus, { cell: string; label: string }> = {
  present: { cell: "bg-on-positive text-positive font-bold", label: "Present" },
  absent: { cell: "bg-accent/10 text-accent font-bold", label: "Absent" },
  not_applicable: { cell: "bg-paper text-mute3", label: "No active membership" },
  unavailable: { cell: "bg-sand text-mute2 [background-image:repeating-linear-gradient(135deg,transparent_0_4px,rgba(27,21,18,0.06)_4px_5px)]", label: "Attendance data unavailable" },
  today: { cell: "bg-paper text-ink font-bold", label: "Today — day not finished" },
  future: { cell: "bg-paper text-faint", label: "Upcoming" },
};

const LEGEND: AttendanceDayStatus[] = ["present", "absent", "unavailable", "not_applicable"];

function dayLabel(day: AttendanceDay): string {
  const date = new Date(`${day.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const extra =
    day.status === "present" && day.checkIns > 1
      ? ` (${day.checkIns} check-ins)`
      : day.visitOutsideMembership
        ? " — checked in without an active membership"
        : "";
  return `${date}: ${STATUS_STYLE[day.status].label}${extra}`;
}

/** Months a range touches, as [year, month] pairs. */
function monthsIn(fromIso: string, toIso: string): [number, number][] {
  const out: [number, number][] = [];
  let [year, month] = fromIso.split("-").map(Number);
  const [endYear, endMonth] = toIso.split("-").map(Number);
  while (year < endYear || (year === endYear && month <= endMonth)) {
    out.push([year, month]);
    month++;
    if (month === 13) {
      month = 1;
      year++;
    }
  }
  return out;
}

function MonthGrid({
  year,
  month,
  days,
  todayIso,
  weekStart,
  showTitle,
}: {
  year: number;
  month: number;
  days: Map<string, AttendanceDay>;
  todayIso: string;
  weekStart: "Monday" | "Sunday";
  showTitle: boolean;
}) {
  const { fromIso, toIso } = monthRange(year, month);
  const firstWeekday = new Date(`${fromIso}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const offset = weekStart === "Monday" ? (firstWeekday + 6) % 7 : firstWeekday;
  const lastDay = Number(toIso.slice(8, 10));
  const headers = weekStart === "Monday" ? ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] : ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const cells: (string | null)[] = [...Array(offset).fill(null)];
  for (let d = 1; d <= lastDay; d++) cells.push(`${fromIso.slice(0, 8)}${String(d).padStart(2, "0")}`);

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {showTitle ? <span className="text-[11px] font-bold text-ink">{MONTHS[month - 1]} {year}</span> : null}
      <div role="grid" aria-label={`${MONTHS[month - 1]} ${year}`} className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {headers.map((h, i) => (
          <span key={`h${i}`} role="columnheader" className="pb-2 text-center text-[10px] font-bold uppercase tracking-[0.1em] text-mute sm:text-[12px]">
            {h}
          </span>
        ))}
        {cells.map((date, i) => {
          if (!date) return <span key={`e${i}`} aria-hidden />;
          const day = days.get(date);
          if (!day) {
            // In the month but outside the selected range.
            return <span key={date} aria-hidden className="flex aspect-square items-center justify-center text-[11px] text-line">{Number(date.slice(8))}</span>;
          }
          const style = STATUS_STYLE[day.status];
          const label = dayLabel(day);
          return (
            <span
              key={date}
              role="gridcell"
              aria-label={label}
              title={label}
              className={`relative flex aspect-square min-h-[34px] items-center justify-center text-[13px] sm:text-[16px] ${style.cell} ${
                date === todayIso ? "outline outline-[1.5px] -outline-offset-[1.5px] outline-ink" : ""
              }`}
            >
              {Number(date.slice(8))}
              {day.visitOutsideMembership ? (
                <span aria-hidden className="absolute bottom-1 h-1 w-1 rounded-full bg-positive" />
              ) : null}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function AttendanceSection({
  memberId,
  todayIso,
  weekStart,
  initial,
}: {
  memberId: string;
  todayIso: string;
  weekStart: "Monday" | "Sunday";
  /** Server-rendered current month, so the summary paints without a spinner. */
  initial: AttendanceResult | null;
}) {
  const [todayYear, todayMonth] = todayIso.split("-").map(Number);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"month" | "range">("month");
  const [cursor, setCursor] = useState({ year: todayYear, month: todayMonth });
  const [range, setRange] = useState<DateRange>({ from: "", to: "" });
  const [result, setResult] = useState<AttendanceResult | null>(initial);
  const [error, setError] = useState<string | null>(initial ? null : "Couldn't load attendance.");
  const [loading, startLoading] = useTransition();
  const requestId = useRef(0);
  const skipFirst = useRef(Boolean(initial));

  const load = useCallback(
    (fromIso: string, toIso: string) => {
      const id = ++requestId.current;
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

  const target = useMemo(
    () => (mode === "range" && range.from && range.to ? { fromIso: range.from, toIso: range.to } : monthRange(cursor.year, cursor.month)),
    [mode, range, cursor],
  );

  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    load(target.fromIso, target.toIso);
  }, [target, load]);

  const atCurrentMonth = cursor.year === todayYear && cursor.month === todayMonth;
  const shift = (delta: number) => {
    setMode("month");
    setCursor(({ year, month }) => {
      const index = year * 12 + (month - 1) + delta;
      const next = { year: Math.floor(index / 12), month: (index % 12) + 1 };
      // Attendance can't exist in the future, so never step past this month.
      return next.year * 12 + next.month > todayYear * 12 + todayMonth ? { year, month } : next;
    });
  };

  // The current month and the 35 before it: attendance only exists for the past.
  const monthOptions = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => {
        const index = todayYear * 12 + (todayMonth - 1) - i;
        const year = Math.floor(index / 12);
        const month = (index % 12) + 1;
        return { value: `${year}-${month}`, label: `${MONTHS[month - 1]} ${year}` };
      }),
    [todayYear, todayMonth],
  );

  const days = useMemo(() => new Map((result?.days ?? []).map((d) => [d.date, d])), [result]);
  const stats = result?.stats;
  const shownMonths = result ? monthsIn(result.fromIso, result.toIso) : [];
  const summary = initial?.stats;
  const percent = (s: { percentage: number | null }) => (s.percentage === null ? "—" : `${s.percentage}%`);

  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading
        label="Attendance"
        action={
          <Button variant="secondary" size="sm" icon={CalendarIcon} onClick={() => setOpen(true)}>
            View calendar
          </Button>
        }
      />
      {summary ? (
        <p className="text-[12px] text-mute">
          {MONTHS[todayMonth - 1]} · <span className="font-bold text-ink">{summary.present}</span> present ·{" "}
          <span className="font-bold text-ink">{summary.absent}</span> absent · {percent(summary)}
        </p>
      ) : null}

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Attendance" title={mode === "range" ? "Custom range" : `${MONTHS[cursor.month - 1]} ${cursor.year}`}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <IconButton icon={PrevPageIcon} label="Previous month" onClick={() => shift(-1)} />
            <div className="w-[170px]">
              <Select
                aria-label="Month"
                value={`${cursor.year}-${cursor.month}`}
                options={monthOptions}
                onChange={(v) => {
                  const [year, month] = v.split("-").map(Number);
                  setMode("month");
                  setCursor({ year, month });
                }}
              />
            </div>
            <IconButton icon={NextPageIcon} label="Next month" disabled={atCurrentMonth && mode === "month"} onClick={() => shift(1)} />
            <div className="ml-auto flex items-center gap-2">
              <DatePicker
                mode="range"
                rangeValue={range}
                onRangeChange={(next) => {
                  setRange(next);
                  setMode(next.from && next.to ? "range" : "month");
                }}
                max={todayIso}
                today={todayIso}
                align="right"
                ariaLabel="Choose a custom date range"
                placeholder="Custom range"
              />
              {mode === "range" ? (
                <Button
                  variant="text"
                  size="sm"
                  icon={RefreshIcon}
                  onClick={() => {
                    setRange({ from: "", to: "" });
                    setMode("month");
                  }}
                >
                  Back to month
                </Button>
              ) : null}
            </div>
          </div>

          <p className="text-[12px] text-mute" aria-live="polite" aria-busy={loading}>
            <span className="font-bold text-ink">{stats ? stats.present : "—"}</span> present ·{" "}
            <span className="font-bold text-ink">{stats ? stats.absent : "—"}</span> absent · {stats ? percent(stats) : "—"}
            {stats && stats.unavailable > 0
              ? ` · ${stats.unavailable} ${stats.unavailable === 1 ? "day" : "days"} without reliable data not counted`
              : ""}
          </p>

          {error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{error}</p>
          ) : null}

          <div className={`transition-opacity ${loading ? "opacity-50" : ""}`}>
            {result ? (
              <div className={`grid gap-4 ${shownMonths.length > 1 ? "sm:grid-cols-2" : ""}`}>
                {shownMonths.map(([y, m]) => (
                  <MonthGrid key={`${y}-${m}`} year={y} month={m} days={days} todayIso={todayIso} weekStart={weekStart} showTitle={mode === "range"} />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: 35 }, (_, i) => (
                  <SkelBlock key={i} className="aspect-square" />
                ))}
              </div>
            )}
          </div>

          <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Legend">
            {LEGEND.map((status) => (
              <li key={status} className="flex items-center gap-1.5 text-[10.5px] text-mute">
                <span aria-hidden className={`h-3 w-3 border border-line ${STATUS_STYLE[status].cell}`} />
                {STATUS_STYLE[status].label}
              </li>
            ))}
          </ul>
        </div>
      </Sheet>
    </div>
  );
}
