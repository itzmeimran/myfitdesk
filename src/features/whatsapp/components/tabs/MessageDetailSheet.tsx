"use client";

import { useState, type ReactNode } from "react";
import { Sheet } from "@/components/Sheet";
import { AsyncButton } from "@/components/AsyncButton";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { whatsappMessageStatusStyle } from "@/core/ui/status-style";
import type { WhatsAppMessageRow } from "@/features/whatsapp/queries";
import { STATUS_LABEL, ORIGIN_LABEL, CATEGORY_LABEL } from "@/features/whatsapp/message-labels";
import { retryWhatsAppMessage } from "@/app/dashboard/whatsapp/retry-actions";

const SENDER_MODE_LABEL: Record<"own_waba" | "managed", string> = {
  own_waba: "Your own WhatsApp Business number",
  managed: "MyFitDesk (shared number)",
};

/** Same "the row is the sheet's own trigger button" pattern as
 * ReceiptSheet.tsx — the closest existing precedent for "click a row to see
 * full detail" in this app. */
/** Only offer a retry for a 'processing' row once it has had a real chance
 * to finish on its own — a message that started sending seconds ago is not
 * stuck, it's just fast. The server independently re-checks the same
 * window against the row's actual `locked_at` before doing anything, so
 * this is a UI convenience, not the real guard. */
const STUCK_AFTER_MS = 60_000;

function isRetryable(message: WhatsAppMessageRow): boolean {
  if (message.status === "failed" || message.status === "skipped") return true;
  if (message.status !== "processing") return false;
  return Date.now() - new Date(message.createdAt).getTime() > STUCK_AFTER_MS;
}

export function MessageDetailSheet({ message, children, className }: { message: WhatsAppMessageRow; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [retrySucceeded, setRetrySucceeded] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {children}
      </button>
      {open ? (
        <Sheet open onClose={() => setOpen(false)} eyebrow="Message" title={message.memberName ?? message.phoneNumberE164}>
          <div className="flex flex-col gap-3.5">
            <Row label="Recipient" value={message.memberName ?? "—"} />
            <Row label="Phone number" value={message.phoneNumberE164} mono />
            <Row label="Template" value={message.templateName ?? "—"} />
            {message.notificationType ? <Row label="Notification type" value={message.notificationType.replaceAll("_", " ")} /> : null}
            {message.recipientRole ? <Row label="Recipient role" value={message.recipientRole} /> : null}
            <Row label="Template category" value={CATEGORY_LABEL[message.category]} />
            <Row label="Trigger source" value={ORIGIN_LABEL[message.origin]} />
            <Row label="Sender mode" value={message.senderMode ? SENDER_MODE_LABEL[message.senderMode] : "Not yet recorded"} />
            <StatusRow status={message.status} />
            <div className="grid grid-cols-2 gap-3">
              <Row label="Created" value={formatTimestamp(message.createdAt)} />
              <Row label="Sent" value={formatTimestamp(message.sentAt)} />
              <Row label="Delivered" value={formatTimestamp(message.deliveredAt)} />
              <Row label="Read" value={formatTimestamp(message.readAt)} />
            </div>
            <Row label="Credits charged" value={`${message.creditsUsed} credit${message.creditsUsed === 1 ? "" : "s"}`} />
            <Row label="Meta message ID" value={message.metaMessageId ?? "Not yet assigned"} mono />
            <Row
              label="Retry status"
              value={
                message.status === "failed" || message.status === "skipped"
                  ? `Attempt ${message.attempts} of ${message.maxAttempts} — no further automatic retry.`
                  : message.status === "processing" && isRetryable(message)
                    ? "Still showing as sending after more than a minute — this may be stuck."
                    : message.nextAttemptAt
                      ? `Retrying automatically — next attempt ${formatTimestamp(message.nextAttemptAt)}.`
                      : message.attempts > 1
                        ? `Delivered after ${message.attempts} attempts.`
                        : "Delivered on the first attempt."
              }
            />
            {message.status === "failed" || message.status === "skipped" ? (
              <div className="border-[1.5px] border-accent bg-accent/8 p-3">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-accent">Failure reason</span>
                <p className="mt-1 text-[12.5px] leading-relaxed text-accent">
                  {message.errorMessage ?? "This message wasn't delivered — no further detail is available."}
                </p>
              </div>
            ) : null}
            {isRetryable(message) && !retrySucceeded ? (
              <div className="flex flex-col gap-1.5">
                <AsyncButton
                  className="min-h-[40px] border-[1.5px] border-ink px-4 text-[12px] font-bold uppercase tracking-[0.08em] text-ink transition-colors hover:bg-ink hover:text-paper"
                  pendingLabel="Retrying…"
                  onClick={async () => {
                    setRetryError(null);
                    const result = await retryWhatsAppMessage(message.id);
                    if (result.error) setRetryError(result.error);
                    else setRetrySucceeded(true);
                  }}
                >
                  Retry now
                </AsyncButton>
                {retryError ? <p className="text-[11.5px] font-medium text-accent">{retryError}</p> : null}
              </div>
            ) : retrySucceeded ? (
              <p className="text-[11.5px] font-semibold text-positive">Retried — refresh to see the result.</p>
            ) : null}
          </div>
        </Sheet>
      ) : null}
    </>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{label}</span>
      <span className={`text-[12.5px] text-ink ${mono ? "font-mono text-[11px]" : ""}`}>{value}</span>
    </div>
  );
}

/** Same badge treatment as the message list row (`whatsappMessageStatusStyle`
 * — one centralized status system, not a second one for the detail view). */
function StatusRow({ status }: { status: WhatsAppMessageRow["status"] }) {
  const { badgeClass, icon: StatusIcon } = whatsappMessageStatusStyle(status);
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Status</span>
      <span
        className={`flex w-fit items-center gap-1 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.06em] ${badgeClass}`}
      >
        <StatusIcon size={ICON_SIZE.badge} aria-hidden />
        {STATUS_LABEL[status]}
      </span>
    </div>
  );
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
}
