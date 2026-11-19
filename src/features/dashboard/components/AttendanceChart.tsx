"use client";

import { useState } from "react";
import type { TodayAttendanceSummary } from "../today-attendance";

export function AttendanceChart({ hourly, expanded = false, selectedHour = null, onSelectHour }: {
  hourly: TodayAttendanceSummary["hourly"];
  expanded?: boolean;
  selectedHour?: number | null;
  onSelectHour?: (hour: number | null) => void;
}) {
  const [activeHour, setActiveHour] = useState<number | null>(null);
  const max = Math.max(1, ...hourly.map((bucket) => bucket.count));
  return (
    <div>
      <div className="mb-4 flex min-h-10 flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-bold text-mute">Unique arrivals by hour</p>
        <p className="text-[12px] text-mute">Hover or tap a bar for details</p>
      </div>
      <div className="grid grid-cols-[repeat(24,minmax(0,1fr))] items-end gap-0.5 sm:gap-1.5" onMouseLeave={() => setActiveHour(null)}>
        {hourly.map((bucket) => (
          <button key={bucket.hour} type="button"
            aria-label={`${bucket.label}: ${bucket.count} ${bucket.count === 1 ? "member" : "members"}${onSelectHour ? ". Filter attendance" : ""}`}
            aria-pressed={onSelectHour ? selectedHour === bucket.hour : undefined}
            onMouseEnter={() => setActiveHour(bucket.hour)} onFocus={() => setActiveHour(bucket.hour)}
            onBlur={() => setActiveHour(null)}
            onClick={() => { setActiveHour(bucket.hour); onSelectHour?.(selectedHour === bucket.hour ? null : bucket.hour); }}
            className="group relative min-w-0 rounded-sm focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rust">
            {activeHour === bucket.hour ? <span role="tooltip" className={`pointer-events-none absolute top-0 z-20 w-max -translate-y-[calc(100%+8px)] bg-ink px-2.5 py-1.5 text-[10px] font-bold text-paper shadow-lg ${bucket.hour === 0 ? "left-0" : bucket.hour === 23 ? "right-0" : "left-1/2 -translate-x-1/2"}`}>
              {bucket.label} · {bucket.count} {bucket.count === 1 ? "member" : "members"} scanned
              <span aria-hidden className={`absolute top-full border-x-4 border-t-4 border-x-transparent border-t-ink ${bucket.hour === 0 ? "left-3" : bucket.hour === 23 ? "right-3" : "left-1/2 -translate-x-1/2"}`} />
            </span> : null}
            <span className={`flex w-full items-end bg-sand/70 transition-colors group-hover:bg-sand ${expanded ? "h-44 sm:h-64" : "h-24"}`}>
              <span className={`block w-full transition-[height,background-color,opacity] duration-300 motion-reduce:transition-none ${selectedHour === bucket.hour ? "bg-rust" : "bg-ink"} ${selectedHour !== null && selectedHour !== bucket.hour ? "opacity-35" : ""}`}
                style={{ height: bucket.count === 0 ? 0 : `${Math.max(5, bucket.count / max * 100)}%` }} />
            </span>
            <span className="mt-2 block h-5 text-left text-[8px] text-mute2 sm:text-[10px]">
              {bucket.hour % 3 === 0 ? <span className="whitespace-nowrap">{bucket.label}</span> : null}
            </span>
          </button>
        ))}
      </div>
      {expanded ? <p className="mt-3 text-[11px] text-mute">Select an hour to filter the members below. Each member is counted at their first arrival.</p> : null}
    </div>
  );
}
