"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { Select } from "@/components/Select";
import { useNavigationPending } from "@/components/NavigationPending";
import { STATUS_FILTER_OPTIONS } from "@/features/whatsapp/message-labels";
import type { WhatsAppMessageStatusFilter } from "@/features/whatsapp/queries";
import type { HistoryRecord, HistoryPeriod } from "@/features/whatsapp/history-period";
import Link from "next/link";

export function MessageHistoryFilters({ date, status, today, record, period, from, to, pageSize }: {
  date: string; status: WhatsAppMessageStatusFilter; today: string;
  record: HistoryRecord; period: HistoryPeriod; from: string; to: string;
  pageSize: number;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { navigate, pendingHref } = useNavigationPending();
  const busy = pendingHref !== null && pendingHref.split("?")[0] === pathname;

  function change(next: { record?: string; period?: string; date?: string; from?: string; to?: string; status?: string }) {
    const params = new URLSearchParams(searchParams.toString());
    const nextRecord = next.record ?? record;
    const nextPeriod = next.period ?? (next.record && !searchParams.has("period")
      ? nextRecord === "messages" ? "today" : "this_month" : period);
    params.set("tab", "history");
    params.set("record", nextRecord);
    params.set("period", nextPeriod);
    params.delete("page");
    params.delete("purchasePage");
    params.delete("date");
    params.delete("from");
    params.delete("to");
    if (nextPeriod === "date") params.set("date", next.date ?? date);
    if (nextPeriod === "custom") {
      params.set("from", next.from ?? from);
      params.set("to", next.to ?? to);
    }
    const nextStatus = next.status ?? status;
    if (nextRecord === "messages" && nextStatus !== "all") params.set("status", nextStatus);
    else params.delete("status");
    navigate(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line bg-paper p-3 sm:p-3.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute">History</span>
          <p className="text-[12px] text-mute">Review messages or every credit transaction, including returned credits.</p>
        </div>
        <Link href="/dashboard/settings#preferences" className="text-[11px] font-semibold text-accent underline underline-offset-2">{pageSize} records per page · Change in preferences</Link>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
        <label className="flex min-w-0 flex-col gap-1 sm:w-[172px]">
          <span className="text-[10px] font-semibold text-mute">Records</span>
          <Select aria-label="History records" disabled={busy} size="compact" value={record} onChange={(value) => change({ record: value })}
            options={[{ value: "messages", label: "Messages" }, { value: "credits", label: "Credit ledger" }, { value: "purchases", label: "Credit purchases" }]} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 sm:w-[172px]">
          <span className="text-[10px] font-semibold text-mute">Period</span>
          <Select aria-label="History period" disabled={busy} size="compact" value={period} onChange={(value) => change({ period: value })}
            options={[{ value: "today", label: "Today" }, { value: "date", label: "Choose date" }, { value: "this_month", label: "This month" }, { value: "last_month", label: "Last month" }, { value: "custom", label: "Date range" }]} />
        </label>
        {period === "date" ? (
          <label className="flex min-w-0 flex-col gap-1 sm:w-[172px]">
            <span className="text-[10px] font-semibold text-mute">Date</span>
            <DatePicker ariaLabel="History date" required disabled={busy} max={today} today={today} value={date} onChange={(value) => change({ date: value })} />
          </label>
        ) : null}
        {period === "custom" ? (
          <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:w-[280px]">
            <span className="text-[10px] font-semibold text-mute">Date range</span>
            <DatePicker mode="range" ariaLabel="History date range" required disabled={busy} max={today} today={today}
              rangeValue={{ from, to }} onRangeChange={(range) => change(range)} />
          </div>
        ) : null}
        {record === "messages" ? (
          <label className="flex min-w-0 flex-col gap-1 sm:w-[154px]">
            <span className="text-[10px] font-semibold text-mute">Status</span>
            <Select aria-label="Status" disabled={busy} options={STATUS_FILTER_OPTIONS} size="compact" value={status} onChange={(value) => change({ status: value })} />
          </label>
        ) : null}
      </div>
    </div>
  );
}
