"use client";

import { useState } from "react";
import { Sheet, SheetRow } from "@/components/Sheet";
import { SendIcon, WhatsAppIcon, CallIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
// SMS sending (sendRenewalReminderSms, MSG91) is temporarily disabled below
// — no DLT template is configured yet, so every send would just surface a
// "not configured" error. Not deleted: the action and its wiring in
// features/members/actions.ts still work as-is; re-enable by restoring the
// import and the SMS SheetRow below once a real template is set up.
// import { sendRenewalReminderSms } from "@/features/members/actions";

/** Send-reminder sheet: WhatsApp / Call — matches the design's remind
 * sheet, minus the SMS row (see comment above). Both are device deep links,
 * no backend needed. */
export function RemindSheet({
  name,
  phone,
  triggerLabel = "Send reminder",
  variant = "secondary",
}: {
  name: string;
  // Kept in the public prop signature (unused here right now) so every
  // call site doesn't need to change when SMS — which needs it — comes
  // back; see the comment above about why SMS is disabled.
  memberId: string;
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
            ? "flex min-h-[46px] w-full items-center justify-center gap-2 border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
            : "flex min-h-[40px] flex-1 items-center justify-center gap-2 border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
        }
      >
        <SendIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
        {triggerLabel}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="Send reminder"
        title={name}
      >
        <div className="flex flex-col gap-1.5">
          <SheetRow
            label="WhatsApp"
            hint="Renewal message, opens WhatsApp"
            icon={WhatsAppIcon}
            showChevron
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
            label="Call now"
            hint="Opens the dialler"
            icon={CallIcon}
            showChevron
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
