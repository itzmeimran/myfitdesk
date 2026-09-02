"use client";

import { useState } from "react";
import { Sheet, SheetRow } from "@/components/Sheet";
import { sendRenewalReminderSms } from "@/features/members/actions";

/** Send-reminder sheet: WhatsApp / SMS / Call — matches the design's remind
 * sheet. WhatsApp and Call are device deep links (no backend needed); SMS
 * sends a real message through MSG91 rather than opening the phone's own
 * SMS app, so it works even from a desktop browser. */
export function RemindSheet({
  name,
  memberId,
  phone,
  triggerLabel = "Send reminder",
  variant = "secondary",
}: {
  name: string;
  memberId: string;
  phone: string | null;
  triggerLabel?: string;
  variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  if (!phone) return null;

  const digits = phone.replace(/[^0-9]/g, "");
  const message = `Hi ${name}, your membership is expiring soon — reply here to renew.`;

  async function handleSendSms() {
    setSending(true);
    setFeedback(null);
    const fd = new FormData();
    fd.set("memberId", memberId);
    const result = await sendRenewalReminderSms({ error: null }, fd);
    setSending(false);
    setFeedback(
      result.error ? { ok: false, message: result.error } : { ok: true, message: "SMS sent." },
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          variant === "primary"
            ? "min-h-[46px] w-full border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
            : "min-h-[40px] flex-1 border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
        }
      >
        {triggerLabel}
      </button>

      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
          setFeedback(null);
        }}
        eyebrow="Send reminder"
        title={name}
      >
        <div className="flex flex-col gap-1.5">
          <SheetRow
            label="WhatsApp"
            hint="Renewal message, opens WhatsApp"
            right="→"
            onClick={() => {
              window.open(
                `https://wa.me/${digits}?text=${encodeURIComponent(message)}`,
                "_blank",
                "noopener,noreferrer",
              );
              setOpen(false);
            }}
          />
          <SheetRow
            label={sending ? "Sending…" : "SMS"}
            hint="Sent via MSG91, no device SMS app needed"
            right="→"
            onClick={() => {
              if (!sending) void handleSendSms();
            }}
          />
          <SheetRow
            label="Call now"
            hint="Opens the dialler"
            right="→"
            onClick={() => {
              window.open(`tel:${phone}`, "_self");
              setOpen(false);
            }}
          />
        </div>
        {feedback ? (
          <p
            className={`border-[1.5px] px-3 py-2 text-[12px] font-medium ${
              feedback.ok
                ? "border-ink bg-sand text-ink"
                : "border-accent bg-accent/8 text-accent"
            }`}
          >
            {feedback.message}
          </p>
        ) : null}
      </Sheet>
    </>
  );
}
