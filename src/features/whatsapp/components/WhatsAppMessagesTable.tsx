import Link from "next/link";
import type { WhatsAppMessageRow, WhatsAppMessageStatusFilter } from "@/features/whatsapp/queries";
import { WhatsAppIcon } from "@/core/ui/icons";

const TABS: { value: WhatsAppMessageStatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "sent", label: "Sent" },
  { value: "delivered", label: "Delivered" },
  { value: "read", label: "Read" },
  { value: "failed", label: "Failed" },
  { value: "skipped", label: "Not sent" },
];

const STATUS_LABEL: Record<WhatsAppMessageRow["status"], string> = {
  queued: "Queued",
  processing: "Sending…",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
  // Never attempted and never charged — out of credits, so nothing reached
  // Meta. Deliberately worded as its own thing rather than folded into
  // "Failed", which would read as a delivery problem.
  skipped: "Not sent",
};

const ORIGIN_LABEL: Record<WhatsAppMessageRow["origin"], string> = {
  single: "Single",
  bulk: "Bulk",
  cron_reminder: "Auto reminder",
  auto_receipt: "Auto receipt",
  webhook_inbound: "Inbound",
};

/** Spec section 11's filterable recent-messages list — All/Sent/Delivered/
 * Failed, plus Read (this app tracks read receipts, so it's worth its own
 * tab). Filter state lives in the URL (`?status=`), same convention as
 * every other filterable dashboard list in this app. */
export function WhatsAppMessagesTable({
  messages,
  activeFilter,
}: {
  messages: WhatsAppMessageRow[];
  activeFilter: WhatsAppMessageStatusFilter;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        {TABS.map((tab) => (
          <Link
            key={tab.value}
            href={tab.value === "all" ? "/dashboard/whatsapp" : `/dashboard/whatsapp?status=${tab.value}`}
            className={`press-scale border-[1.5px] px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] transition-colors ${
              activeFilter === tab.value ? "border-ink bg-ink text-paper" : "border-line text-mute hover:border-ink hover:text-ink"
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      {messages.length === 0 ? (
        <div className="fade-in flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-12 text-center">
          <WhatsAppIcon size={26} className="text-mute3" aria-hidden />
          <span className="text-[12px] font-semibold text-mute">No messages here yet.</span>
        </div>
      ) : (
        <div className="fade-in flex flex-col divide-y-[1.5px] divide-line border-[1.5px] border-line">
          {messages.map((m) => (
            <div key={m.id} className="flex flex-col gap-1 px-3.5 py-2.5 transition-colors hover:bg-sand/30">
              <div className="flex items-center justify-between gap-2 text-[12.5px]">
                <span className="min-w-0 flex-1 truncate font-semibold">{m.memberName ?? m.phoneNumberE164}</span>
                <span className="flex-shrink-0 text-[10px] font-bold uppercase tracking-[0.08em] text-mute">
                  {ORIGIN_LABEL[m.origin]}
                </span>
                <span className="flex-shrink-0 text-[11.5px] font-bold">{STATUS_LABEL[m.status]}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-mute">
                <span className="min-w-0 flex-1 truncate">{m.templateName ?? "—"}</span>
                <span className="flex-shrink-0">{m.creditsUsed} credit{m.creditsUsed === 1 ? "" : "s"}</span>
              </div>
              {m.status === "failed" && m.errorMessage ? (
                <p className="text-[11px] font-medium text-accent">{m.errorMessage}</p>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
