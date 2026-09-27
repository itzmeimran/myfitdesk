"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { Select } from "@/components/Select";
import { useNavigationPending } from "@/components/NavigationPending";
import { STATUS_FILTER_OPTIONS } from "@/features/whatsapp/message-labels";
import type { WhatsAppMessageStatusFilter } from "@/features/whatsapp/queries";

/**
 * The History page intentionally has only the two controls needed during
 * day-to-day support: one calendar day and one delivery status. A change is
 * applied immediately and resets pagination, keeping this a small toolbar
 * instead of the previous six-control filter form.
 */
export function MessageHistoryFilters({
  date,
  status,
  today,
}: {
  date: string;
  status: WhatsAppMessageStatusFilter;
  today: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { navigate, pendingHref } = useNavigationPending();

  function hrefFor(next: { date?: string; status?: string }) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", "history");
    params.delete("page");

    const nextDate = next.date ?? date;
    const nextStatus = next.status ?? status;
    params.set("date", nextDate);
    if (nextStatus === "all") params.delete("status");
    else params.set("status", nextStatus);

    return `${pathname}?${params.toString()}`;
  }

  const busy = pendingHref !== null && pendingHref.split("?")[0] === pathname;

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line bg-paper p-3 sm:flex-row sm:items-end sm:justify-between sm:p-3.5">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute">Message history</span>
        <p className="text-[12px] text-mute">Newest messages for one day, 25 at a time.</p>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(130px,0.8fr)] gap-2 sm:flex sm:flex-shrink-0">
        <DatePicker
          ariaLabel="History date"
          className="sm:w-[172px]"
          disabled={busy}
          max={today}
          today={today}
          value={date}
          onChange={(nextDate) => navigate(hrefFor({ date: nextDate }), { scroll: false })}
        />
        <Select
          aria-label="Status"
          className="min-w-0 sm:w-[154px]"
          disabled={busy}
          options={STATUS_FILTER_OPTIONS}
          size="compact"
          value={status}
          onChange={(value) => navigate(hrefFor({ status: value }), { scroll: false })}
        />
      </div>
    </div>
  );
}
