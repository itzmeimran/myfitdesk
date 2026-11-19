"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { AttendanceChart } from "./AttendanceChart";
import type { TodayAttendanceSummary } from "../today-attendance";
import type { AttendanceMemberDetails } from "../attendance-details";
import { statusPillClass } from "@/core/ui/status-style";

function dateLabel(value: string | null) {
  return value ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${value}T00:00:00Z`)) : "—";
}

export function AttendanceView({ summary, members, branchSuffix, timeZone, selectedDate, today, dateLabel: selectedDateLabel }: {
  summary: TodayAttendanceSummary;
  members: AttendanceMemberDetails[];
  branchSuffix: string;
  timeZone: string;
  selectedDate: string;
  today: string;
  dateLabel: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  function changeDate(date: string) {
    if (!date || date === selectedDate) return;
    const next = new URLSearchParams(params.toString());
    next.set("date", date);
    startTransition(() => router.replace(`${pathname}?${next}`, { scroll: false }));
  }
  const [hour, setHour] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const details = new Map(members.map((member) => [member.id, member]));
  const hourFormatter = new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone });
  const rows = summary.arrivals.filter((arrival) => {
    const member = details.get(arrival.memberId);
    return (hour === null || Number(hourFormatter.format(new Date(arrival.firstAt))) === hour)
      && `${arrival.name} ${member?.memberCode ?? ""}`.toLowerCase().includes(search.trim().toLowerCase());
  });
  const pages = Math.max(1, Math.ceil(rows.length / 25));
  const currentPage = Math.min(page, pages);
  return (
    <div className="relative flex min-w-0 flex-1 flex-col gap-6" aria-busy={pending}>
      {pending ? <div className="absolute inset-0 z-40 flex items-center justify-center bg-paper/85 backdrop-blur-[1px]">
        <div role="status" className="flex items-center gap-3 border-[1.5px] border-ink bg-paper px-5 py-4 text-sm font-bold shadow-lg">
          <span aria-hidden className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-rust motion-reduce:animate-none" />
          Loading attendance…
        </div>
      </div> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-bold">Attendance date</span>
          <DatePicker value={selectedDate} today={today} max={today} onChange={changeDate} disabled={pending} ariaLabel="Choose attendance date" />
          {selectedDate !== today ? <button type="button" disabled={pending} onClick={() => changeDate(today)} className="px-3 py-2 text-xs font-bold text-rust hover:bg-sand/60">Today</button> : null}
        </div>
        <p role="status" className="text-xs text-mute">{pending ? "Loading attendance..." : "Choose a date to view past attendance."}</p>
      </div>
      <section aria-label={`${selectedDateLabel} attendance chart`} className="border-[1.5px] border-line bg-paper p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-[10px] font-bold uppercase tracking-widest text-mute">{selectedDate === today ? "Today's attendance" : `Attendance · ${selectedDateLabel}`}</p>
            <p className="mt-2 font-display text-4xl">{summary.uniqueMembers} <span className="font-body text-sm text-mute">unique members</span></p></div>
          {hour !== null ? <button type="button" onClick={() => { setHour(null); setPage(1); }} className="px-3 py-2 text-xs font-bold text-rust hover:bg-sand/60">Clear hour filter ×</button> : null}
        </div>
        <AttendanceChart hourly={summary.hourly} expanded selectedHour={hour} onSelectHour={(value) => { setHour(value); setPage(1); }} />
      </section>
      <section aria-label="Members who entered the gym" className="flex min-w-0 flex-1 flex-col border-[1.5px] border-line bg-paper">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4 sm:px-6">
          <div><h2 className="text-sm font-bold">Members who entered</h2><p className="mt-1 text-xs text-mute">{rows.length} {rows.length === 1 ? "member" : "members"} · {selectedDateLabel}{hour !== null ? ` · ${summary.hourly[hour].label}` : ""}</p></div>
          <input aria-label="Search attendance by member name or ID" placeholder="Search name or member ID" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} className="w-full border border-line bg-paper px-3 py-2.5 text-xs outline-none focus:border-rust sm:w-64" />
        </div>
        <div className="flex-1 overflow-x-auto">
          <table className={`w-full min-w-[760px] border-collapse text-left text-xs ${rows.length === 0 ? "h-full" : ""}`}>
            <caption className="sr-only">{selectedDateLabel}: first arrival per member. Select a row to open their details.</caption>
            <thead className="bg-sand/40 text-[10px] uppercase tracking-wider text-mute"><tr>
              {["S. No.", "Member ID", "Member name", "First arrival", "Membership status", "Plan details", "Expiry date"].map((label) => <th key={label} scope="col" className="px-4 py-3 font-bold">{label}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-line">
              {rows.slice((currentPage - 1) * 25, currentPage * 25).map((arrival, index) => {
                const member = details.get(arrival.memberId);
                const href = `/dashboard/members/${arrival.memberId}${branchSuffix}`;
                const cells = [<span key="number" className="tabular-nums text-mute">{(currentPage - 1) * 25 + index + 1}</span>, member?.memberCode ?? "—", <span key="name" className="font-bold text-ink group-hover:text-rust">{arrival.name}</span>, arrival.timeLabel,
                  <span key="status" className={`inline-flex whitespace-nowrap px-2 py-1 text-[10px] font-bold ${statusPillClass(member?.status ?? "No plan")}`}>{member?.status ?? "No plan"}</span>,
                  <span key="plan">{member?.planName ?? "No plan"}{member?.startsOn ? <span className="mt-1 block text-[10px] text-mute">From {dateLabel(member.startsOn)}</span> : null}</span>, dateLabel(member?.endsOn ?? null)];
                return <tr key={arrival.memberId} className="group transition-colors duration-200 hover:bg-sand/60 focus-within:bg-sand/60 motion-reduce:transition-none">
                  {cells.map((cell, cellIndex) => <td key={cellIndex} className="relative p-0">
                    <Link href={href} tabIndex={cellIndex === 2 ? 0 : -1} aria-label={`View ${arrival.name}'s member details`} className="static block px-4 py-4 after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-rust">{cell}</Link>
                  </td>)}
                </tr>;
              })}
              {rows.length === 0 ? <tr><td colSpan={7} className="px-4 py-12 text-center text-mute">{summary.uniqueMembers === 0 ? (selectedDate === today ? "No members have entered today yet." : `No attendance recorded for ${selectedDateLabel}.`) : "No members match your filters."}</td></tr> : null}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-mute">
          <span aria-live="polite">Page {currentPage} of {pages}</span>
          <div className="flex gap-2"><button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="border border-line px-3 py-2 hover:bg-sand disabled:opacity-40">Previous</button><button type="button" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)} className="border border-line px-3 py-2 hover:bg-sand disabled:opacity-40">Next</button></div>
        </div>
      </section>
    </div>
  );
}
