"use client";

import { useState } from "react";
import { Sheet, SheetRow } from "@/components/Sheet";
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
            ? "min-h-[46px] w-full border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
            : "min-h-[40px] flex-1 border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
        }
      >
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
