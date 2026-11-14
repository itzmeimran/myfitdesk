import Link from "next/link";
import { Rise } from "@/components/Rise";
import type { TodayAttendanceSummary } from "../today-attendance";

export function TodayAttendanceCard({
  summary,
  branchSuffix,
}: {
  summary: TodayAttendanceSummary;
  branchSuffix: string;
}) {
  const max = Math.max(1, ...summary.hourly.map((bucket) => bucket.count));
  const first = summary.arrivals.at(-1) ?? null;

  return (
    <Rise delay={0.42}>
      <section className="border-[1.5px] border-line bg-paper">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b-[1.5px] border-line px-4 py-4 md:px-5">
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">Today&apos;s attendance</span>
            <span className="font-display text-[32px] leading-none tracking-[-0.025em]">{summary.uniqueMembers}</span>
            <span className="text-[11.5px] text-mute">
              unique {summary.uniqueMembers === 1 ? "member" : "members"}
              {first ? ` · first arrival ${first.timeLabel}` : " · no arrivals yet"}
            </span>
          </div>
          <span className="border border-line px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-mute">
            First scan only
          </span>
        </header>

        <div className="grid lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="min-w-0 border-b-[1.5px] border-line px-4 py-4 lg:border-b-0 lg:border-r-[1.5px] md:px-5">
            <p className="mb-3 text-[11px] font-bold text-mute">Unique arrivals by hour</p>
            <div className="overflow-x-auto pb-1">
              <div className="grid min-w-[620px] grid-cols-[repeat(24,minmax(0,1fr))] items-end gap-1.5">
                {summary.hourly.map((bucket) => (
                  <div key={bucket.hour} className="flex min-w-0 flex-col items-center gap-1.5">
                    <span className="text-[9px] font-bold tabular-nums text-mute">
                      {bucket.count > 0 ? bucket.count : ""}
                    </span>
                    <div className="flex h-20 w-full items-end bg-sand/70">
                      <span
                        className="block w-full bg-ink transition-[height]"
                        style={{ height: bucket.count === 0 ? 0 : `${Math.max(10, (bucket.count / max) * 100)}%` }}
                      />
                    </div>
                    <span className="h-3 whitespace-nowrap text-[8.5px] text-mute2">
                      {bucket.hour % 3 === 0 ? bucket.label.replace(":00", "") : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-col">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-[11px] font-bold">First arrivals</span>
              <span className="text-[10px] text-mute">Latest five</span>
            </div>
            {summary.arrivals.length === 0 ? (
              <p className="px-4 py-8 text-center text-[12px] text-mute">The first biometric entry will appear here.</p>
            ) : (
              <div className="divide-y divide-line">
                {summary.arrivals.slice(0, 5).map((arrival) => (
                  <Link
                    key={arrival.memberId}
                    href={`/dashboard/members/${arrival.memberId}${branchSuffix}`}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-sand/60"
                  >
                    <span className="min-w-0 truncate text-[12px] font-bold">{arrival.name}</span>
                    <span className="flex-shrink-0 text-[11px] tabular-nums text-mute">{arrival.timeLabel}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </Rise>
  );
}
