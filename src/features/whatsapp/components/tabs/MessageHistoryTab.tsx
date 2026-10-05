import { createClient } from "@/core/db/server-client";
import { listWhatsAppMessagePage, type WhatsAppMessageStatusFilter, type PaginatedWhatsAppMessages } from "@/features/whatsapp/queries";
import { resolveHistoryPeriod, type HistoryPeriodParams } from "@/features/whatsapp/history-period";
import { getCreditUsageSummary, listCreditTransactionPage, type CreditTransactionPage, type CreditUsageSummary } from "@/features/whatsapp/credit-history";
import { MessageHistoryFilters } from "./MessageHistoryFilters";
import { MessageHistoryList } from "./MessageHistoryList";
import { CreditHistoryList } from "./CreditHistoryList";
import { resolveWhatsAppHistoryPageSize } from "@/features/preferences/whatsapp-page-size";

const VALID_STATUSES: WhatsAppMessageStatusFilter[] = ["all", "queued", "processing", "sent", "delivered", "read", "failed", "skipped"];

export type MessageHistorySearchParams = HistoryPeriodParams & { status?: string; page?: string };

export async function MessageHistoryTab({ organizationId, timeZone, params, preferredPageSize }: {
  organizationId: string; timeZone: string; params: MessageHistorySearchParams; preferredPageSize?: number;
}) {
  const range = resolveHistoryPeriod(params, timeZone);
  const pageSize = resolveWhatsAppHistoryPageSize(preferredPageSize);
  const status: WhatsAppMessageStatusFilter = VALID_STATUSES.includes(params.status as WhatsAppMessageStatusFilter)
    ? params.status as WhatsAppMessageStatusFilter : "all";
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const client = await createClient();
  let messages: PaginatedWhatsAppMessages | null = null;
  let credits: CreditTransactionPage | null = null;
  let summary: CreditUsageSummary | undefined;
  try {
    if (range.record === "messages") {
      messages = await listWhatsAppMessagePage(client, organizationId, {
        status, fromInstant: range.fromInstant, toInstant: range.toInstant,
      }, requestedPage, pageSize);
    } else {
      [credits, summary] = await Promise.all([
        listCreditTransactionPage(client, organizationId, {
          record: range.record, fromInstant: range.fromInstant, toInstant: range.toInstant,
        }, requestedPage, pageSize),
        range.record === "credits" ? getCreditUsageSummary(client, organizationId, range.fromInstant, range.toInstant) : undefined,
      ]);
    }
  } catch (error) {
    console.error("WhatsApp history failed to load", error);
  }
  return (
    <div className="flex flex-col gap-3.5">
      <MessageHistoryFilters date={range.date} status={status} today={range.today} record={range.record}
        period={range.period} from={range.from} to={range.to} pageSize={pageSize} />
      {messages ? <MessageHistoryList dateLabel={range.label} showDate={range.from !== range.to}
        messages={messages.messages} page={messages.page} pageSize={messages.pageSize} timeZone={timeZone} total={messages.total} />
        : credits ? <CreditHistoryList result={credits} summary={summary} label={range.label} purchases={range.record === "purchases"} />
        : <p className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">We couldn&apos;t load these records just now. Refresh to try again.</p>}
    </div>
  );
}
