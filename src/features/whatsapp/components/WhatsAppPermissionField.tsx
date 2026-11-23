"use client";

import { useState } from "react";
import { Select } from "@/components/Select";
import type { WhatsAppPermissionStatus } from "../permission-status";

const OPTIONS = [
  { value: "unknown", label: "No permission recorded", hint: "Existing delivery rules apply; this is not consent." },
  { value: "opted_in", label: "Permission recorded", hint: "The contact agreed to receive WhatsApp messages." },
  { value: "opted_out", label: "Do not send", hint: "Blocks campaigns, reminders, receipts and scheduled sends." },
] as const;

const HINTS: Record<WhatsAppPermissionStatus, string> = {
  unknown: "No permission evidence is recorded. This does not claim that the contact consented.",
  opted_in: "Permission is recorded with the current user and time in the consent history.",
  opted_out: "All WhatsApp sends to this number are blocked for this gym, including queued sends.",
};

export function WhatsAppPermissionField({
  defaultValue = "unknown",
  value,
  onChange,
  name = "whatsappPermissionStatus",
}: {
  defaultValue?: WhatsAppPermissionStatus;
  value?: WhatsAppPermissionStatus;
  onChange?: (status: WhatsAppPermissionStatus) => void;
  name?: string;
}) {
  const controlled = value !== undefined;
  const [innerValue, setInnerValue] = useState<WhatsAppPermissionStatus>(defaultValue);
  const current = controlled ? value : innerValue;

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">WhatsApp permission</span>
      <Select
        name={name}
        options={OPTIONS}
        value={current}
        onChange={(next) => {
          const status = next as WhatsAppPermissionStatus;
          if (!controlled) setInnerValue(status);
          onChange?.(status);
        }}
        aria-label="WhatsApp permission"
      />
      <p className="text-[10.5px] leading-relaxed text-mute">{HINTS[current]}</p>
    </div>
  );
}

