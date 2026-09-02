"use client";

import { useState } from "react";
import { Sheet, SheetRow } from "@/components/Sheet";

/** Send-reminder sheet: WhatsApp / SMS / Call, each a real device deep link
 * (no backend needed) — matches the design's remind sheet. */
export function RemindSheet({
  name,
  phone,
  triggerLabel = "Send reminder",
  variant = "secondary",
}: {
  name: string;
  phone: string | null;
  triggerLabel?: string;
  variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = useState(false);

  if (!phone) return null;

  const digits = phone.replace(/[^0-9]/g, "");
  const message = `Hi ${name}, your membership is expiring soon — reply here to renew.`;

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

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Send reminder" title={name}>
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
            label="SMS"
            hint="Short text with the same message"
            right="→"
            onClick={() => {
              window.open(`sms:${phone}?body=${encodeURIComponent(message)}`, "_self");
              setOpen(false);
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
      </Sheet>
    </>
  );
}
