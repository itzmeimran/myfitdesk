import { createClient } from "@/core/db/server-client";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { addDaysIso, todayIsoInTimeZone } from "@/core/membership/status";
import {
  listWhatsAppMessagePage,
  type WhatsAppMessageStatusFilter,
} from "@/features/whatsapp/queries";
import { MessageHistoryFilters } from "./MessageHistoryFilters";
import { MessageHistoryList } from "./MessageHistoryList";

const PAGE_SIZE = 25;
const VALID_STATUSES: WhatsAppMessageStatusFilter[] = [
  "all",
  "queued",
  "processing",
  "sent",
  "delivered",
  "read",
  "failed",
  "skipped",
];

export type MessageHistorySearchParams = {
  status?: string;
  date?: string;
  page?: string;
};

function isIsoDate(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

/**
 * A deliberately small daily audit view: one date, one optional status,
 * newest first, and 25 database-paginated rows. This keeps the operational
 * question ("what happened today?") fast without loading the full message
 * history or exposing a wall of low-value filter dropdowns.
 */
export async function MessageHistoryTab({
  organizationId,
  timeZone,
  params,
}: {
  organizationId: string;
  timeZone: string;
  params: MessageHistorySearchParams;
}) {
  const today = todayIsoInTimeZone(timeZone);
  const date = isIsoDate(params.date) ? params.date : today;
  const status: WhatsAppMessageStatusFilter = VALID_STATUSES.includes(params.status as WhatsAppMessageStatusFilter)
    ? (params.status as WhatsAppMessageStatusFilter)
    : "all";
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);

  const supabase = await createClient();
  const result = await listWhatsAppMessagePage(
    supabase,
    organizationId,
    {
      status,
      fromInstant: startOfZonedDayUtcIso(date, timeZone),
      toInstant: startOfZonedDayUtcIso(addDaysIso(date, 1), timeZone),
    },
    requestedPage,
    PAGE_SIZE,
  );

  return (
    <div className="flex flex-col gap-3.5">
      <MessageHistoryFilters date={date} status={status} today={today} />
      <MessageHistoryList
        date={date}
        messages={result.messages}
        page={result.page}
        pageSize={result.pageSize}
        timeZone={timeZone}
        total={result.total}
      />
    </div>
  );
}
