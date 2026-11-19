"use client";

import { InteractiveAreaChart } from "@/components/charts/InteractiveAreaChart";
import type { TodayAttendanceSummary } from "../today-attendance";

export function AttendanceChart({ hourly, expanded = false, selectedHour = null, onSelectHour }: {
  hourly: TodayAttendanceSummary["hourly"];
  expanded?: boolean;
  selectedHour?: number | null;
  onSelectHour?: (hour: number | null) => void;
}) {
  const points = hourly.map((bucket) => ({
    key: String(bucket.hour),
    label: bucket.label,
    value: bucket.count,
  }));
  const lastActiveHour = hourly.reduce((latest, bucket, index) => bucket.count > 0 ? index : latest, 0);

  return (
    <div>
      <div className="mb-2 flex min-h-10 flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-bold text-mute">Unique arrivals by hour</p>
        <p className="text-[11px] text-mute sm:text-[12px]">Scroll to explore · long-press to inspect</p>
      </div>
      <InteractiveAreaChart
        points={points}
        ariaLabel="Hourly attendance chart. Swipe horizontally to scroll. Long-press and drag to inspect hours. Use arrow keys to move and Enter to filter."
        heightClassName={expanded ? "h-64 sm:h-72" : "h-40"}
        minPlotWidth={expanded ? 720 : 520}
        initialIndex={lastActiveHour}
        selectedIndex={selectedHour}
        onSelectIndex={onSelectHour}
        xTickLabel={(_, index) => index % 3 === 0 ? hourly[index].label : null}
        tooltipTitle={(point) => point.label}
        tooltipValue={(point) => <><span className="font-bold tabular-nums">{point.value}</span> {point.value === 1 ? "member" : "members"} scanned</>}
        emptyLabel="No members scanned in this period"
      />
      {expanded ? <p className="mt-3 text-[11px] text-mute">Tap an hour to filter the members below. Each member is counted at their first arrival.</p> : null}
    </div>
  );
}
