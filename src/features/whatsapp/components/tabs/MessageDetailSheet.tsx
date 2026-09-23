"use client";

import { useState, type ReactNode } from "react";
import { Sheet } from "@/components/Sheet";
import type { WhatsAppMessageRow } from "@/features/whatsapp/queries";
import { STATUS_LABEL, ORIGIN_LABEL, CATEGORY_LABEL } from "@/features/whatsapp/message-labels";

const SENDER_MODE_LABEL: Record<"own_waba" | "managed", string> = {
  own_waba: "Your own WhatsApp Business number",
  managed: "MyFitDesk (shared number)",
};

/** Same "the row is the sheet's own trigger button" pattern as
 * ReceiptSheet.tsx — the closest existing precedent for "click a row to see
 * full detail" in this app. */
export function MessageDetailSheet({ message, children, className }: { message: WhatsAppMessageRow; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);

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
            <Row label="Template category" value={CATEGORY_LABEL[message.category]} />
            <Row label="Trigger source" value={ORIGIN_LABEL[message.origin]} />
            <Row label="Sender mode" value={message.senderMode ? SENDER_MODE_LABEL[message.senderMode] : "Not yet recorded"} />
            <Row label="Status" value={STATUS_LABEL[message.status]} />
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
                  ? `Attempt ${message.attempts} of ${message.maxAttempts} — no further retry.`
                  : message.nextAttemptAt
                    ? `Retrying — next attempt ${formatTimestamp(message.nextAttemptAt)}.`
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

function formatTimestamp(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}
