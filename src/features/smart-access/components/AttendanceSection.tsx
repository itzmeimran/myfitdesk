"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { SectionHeading } from "@/components/SectionHeading";
import { DatePicker, type DateRange } from "@/components/DatePicker";
import { Button } from "@/components/Button";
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
  /** Server-rendered current month, so the section paints without a spinner. */
  initial: AttendanceResult | null;
}) {
  const [todayYear, todayMonth] = todayIso.split("-").map(Number);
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

  const shift = (delta: number) => {
    setMode("month");
    setCursor(({ year, month }) => {
      const index = year * 12 + (month - 1) + delta;
      return { year: Math.floor(index / 12), month: (index % 12) + 1 };
    });
  };

  const days = useMemo(() => new Map((result?.days ?? []).map((d) => [d.date, d])), [result]);
  const stats = result?.stats;
  const shownMonths = result ? monthsIn(result.fromIso, result.toIso) : [];

  const tracked = stats ? stats.present + stats.absent : 0;
  const titleMonth = `${MONTHS[cursor.month - 1]} ${cursor.year}`;

  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading label="Attendance" />
      <div className="flex flex-col gap-5 border-[1.5px] border-line p-3.5 sm:p-5 lg:flex-row lg:gap-0 lg:p-6">
        <div className="flex min-w-0 flex-col gap-4 lg:w-[min(100%,420px)] lg:shrink-0 lg:pr-8">
          <div className="grid grid-cols-[44px_1fr_44px] border-[1.5px] border-line">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => shift(-1)}
              className="flex h-11 items-center justify-center border-r-[1.5px] border-line text-ink hover:bg-sand"
            >
              <PrevPageIcon size={16} aria-hidden />
            </button>
            <div className="flex min-w-0 items-center justify-center gap-2 px-2 font-display text-[15px] tracking-[-0.01em] sm:text-[17px]">
              <CalendarIcon size={16} aria-hidden />
              <span className="truncate">{mode === "range" ? "Custom range" : titleMonth}</span>
            </div>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => shift(1)}
              className="flex h-11 items-center justify-center border-l-[1.5px] border-line text-ink hover:bg-sand"
            >
              <NextPageIcon size={16} aria-hidden />
            </button>
          </div>

          {error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{error}</p>
          ) : null}

          <div className={`transition-opacity ${loading ? "opacity-50" : ""}`} aria-busy={loading}>
            {result ? (
              <div className={`grid gap-5 ${shownMonths.length > 1 ? "sm:grid-cols-2" : ""}`}>
                {shownMonths.map(([y, m]) => (
                  <MonthGrid key={`${y}-${m}`} year={y} month={m} days={days} todayIso={todayIso} weekStart={weekStart} showTitle={mode === "range"} />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-7 gap-1.5">
                {Array.from({ length: 35 }, (_, i) => (
                  <SkelBlock key={i} className="aspect-square" />
                ))}
              </div>
            )}
          </div>

          <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Legend">
            {LEGEND.map((status) => (
              <li key={status} className="flex items-center gap-1.5 text-[12px] text-mute">
                <span aria-hidden className={`h-3.5 w-3.5 border border-line ${STATUS_STYLE[status].cell}`} />
                {STATUS_STYLE[status].label}
              </li>
            ))}
            <li className="flex items-center gap-1.5 text-[12px] text-mute">
              <span aria-hidden className="h-3.5 w-3.5 border-[1.5px] border-ink" /> Today
            </li>
          </ul>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-5 border-t-[1.5px] border-line pt-5 lg:border-l-[1.5px] lg:border-t-0 lg:pl-8 lg:pt-0">
          <div className="flex flex-wrap items-center gap-2">
            <DatePicker
              mode="range"
              rangeValue={range}
              onRangeChange={(next) => {
                setRange(next);
                setMode(next.from && next.to ? "range" : "month");
              }}
              max={todayIso}
              today={todayIso}
              align="left"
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

          <div className="grid grid-cols-3 lg:grid-cols-1 lg:my-auto" aria-live="polite" aria-busy={loading}>
            {[
              { label: "Present", value: stats ? String(stats.present) : "—", tone: "text-positive", note: null },
              { label: "Absent", value: stats ? String(stats.absent) : "—", tone: "text-accent", note: null },
              {
                label: "Attendance",
                value: stats?.percentage === null || stats?.percentage === undefined ? "—" : `${Math.round(stats.percentage)}%`,
                tone: "text-ink",
                note: stats ? `${stats.present} of ${tracked} tracked days` : null,
              },
            ].map((item) => (
              <div key={item.label} className="flex flex-col gap-1 border-line py-1 pr-2 not-first:border-l-[1.5px] not-first:pl-3 lg:border-l-0 lg:py-5 lg:pl-0 lg:not-first:border-l-0 lg:not-first:border-t-[1.5px] lg:not-first:pl-0 lg:first:pt-0">
                <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-mute">{item.label}</span>
                <span className={`font-display text-[28px] leading-none tracking-[-0.02em] sm:text-[34px] lg:text-[44px] ${item.tone}`}>{item.value}</span>
                {item.note ? <span className="text-[11px] text-mute sm:text-[13px]">{item.note}</span> : null}
              </div>
            ))}
          </div>
          {stats && stats.unavailable > 0 ? (
            <p className="text-[11px] leading-relaxed text-mute">
              {stats.unavailable} {stats.unavailable === 1 ? "day has" : "days have"} no reliable attendance data and {stats.unavailable === 1 ? "isn't" : "aren't"} counted.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
