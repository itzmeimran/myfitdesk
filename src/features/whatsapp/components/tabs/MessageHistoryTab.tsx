import { createClient } from "@/core/db/server-client";
import { listWhatsAppMessages, type WhatsAppMessageFilters, type WhatsAppMessageStatusFilter } from "@/features/whatsapp/queries";
import { MessageHistoryFilters } from "./MessageHistoryFilters";
import { MessageHistoryList } from "./MessageHistoryList";

const VALID_STATUSES: WhatsAppMessageStatusFilter[] = ["all", "sent", "delivered", "read", "failed", "queued", "skipped"];
const VALID_CATEGORIES = ["utility", "marketing", "authentication"] as const;
const VALID_ORIGINS = ["single", "bulk", "cron_reminder", "auto_receipt", "webhook_inbound"] as const;

export type MessageHistorySearchParams = {
  status?: string;
  category?: string;
  origin?: string;
  template?: string;
  from?: string;
  to?: string;
};

/** The real audit trail (spec section 3) — filterable, searchable, with a
 * per-message detail drawer. Fetches up to 200 rows matching the server-side
 * filters (status/category/origin/template/date range); the search box in
 * MessageHistoryList narrows within that page client-side. */
export async function MessageHistoryTab({ organizationId, params }: { organizationId: string; params: MessageHistorySearchParams }) {
  const status: WhatsAppMessageStatusFilter = VALID_STATUSES.includes(params.status as WhatsAppMessageStatusFilter)
    ? (params.status as WhatsAppMessageStatusFilter)
    : "all";
  const category = VALID_CATEGORIES.includes(params.category as (typeof VALID_CATEGORIES)[number])
    ? (params.category as (typeof VALID_CATEGORIES)[number])
    : undefined;
  const origin = VALID_ORIGINS.includes(params.origin as (typeof VALID_ORIGINS)[number])
    ? (params.origin as (typeof VALID_ORIGINS)[number])
    : undefined;

  const filters: WhatsAppMessageFilters = {
    status,
    category,
    origin,
    templateName: params.template || undefined,
    from: params.from || undefined,
    to: params.to || undefined,
  };

  const supabase = await createClient();
  const messages = await listWhatsAppMessages(supabase, organizationId, filters, 200);

  return (
    <div className="flex flex-col gap-4">
      <MessageHistoryFilters
        initial={{
          status,
          category: category ?? "all",
          origin: origin ?? "all",
          template: params.template ?? "all",
          from: params.from ?? "",
          to: params.to ?? "",
        }}
      />
      <MessageHistoryList messages={messages} />
    </div>
  );
}
