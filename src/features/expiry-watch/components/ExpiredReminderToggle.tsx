"use client";

import { useState } from "react";
import { Toggle } from "@/components/Toggle";
import { setExpiredReminderEnabled } from "@/features/expiry-watch/actions";
import { RECENTLY_EXPIRED_DAYS } from "@/core/membership/status";

/** Instant, no submit button — same fire-and-forget shape as the Overview
 * money-mask toggle (`CollectedCard.tsx` / `setHideFinancialAmounts`): the
 * switch flips immediately and only reverts if the save actually fails. */
export function ExpiredReminderToggle({
  initialEnabled,
  disabled,
}: {
  initialEnabled: boolean;
  disabled: boolean;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-1.5">
      <Toggle
        checked={enabled}
        disabled={disabled}
        onChange={(next) => {
          setEnabled(next);
          setError(null);
          void setExpiredReminderEnabled(next).then((result) => {
            if (result.error) {
              setEnabled(!next);
              setError(result.error);
            }
          });
        }}
        label="Message expired members automatically"
        hint={`One WhatsApp message, ${RECENTLY_EXPIRED_DAYS} days after a membership expires. Costs 1 credit.`}
      />
      {error ? <p className="text-[11px] font-medium text-accent">{error}</p> : null}
    </div>
  );
}
