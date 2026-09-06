"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { RenewIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { ExtendMembershipForm } from "./ExtendMembershipForm";

/** Purpose-built sheet for pushing out a membership's expiry date on its
 * *current* plan — the counterpart to SellMembershipSheet's "Change plan"
 * mode, which swaps the plan instead. Kept as its own component (not a mode
 * flag on SellMembershipSheet) because the two flows take genuinely
 * different inputs: this one never shows a plan picker or a start date. */
export function ExtendMembershipSheet({
  memberId,
  subscriptionId,
  planId,
  planName,
  currentEndDate,
  currentDurationDays,
  agreedPriceMinor,
  label,
}: {
  memberId: string;
  subscriptionId: string;
  planId: string | null;
  planName: string;
  currentEndDate: string;
  currentDurationDays: number;
  agreedPriceMinor: number;
  label: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[46px] w-full items-center justify-center gap-2 border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
      >
        <RenewIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Membership" title={`Extend ${planName}`}>
        <ExtendMembershipForm
          memberId={memberId}
          subscriptionId={subscriptionId}
          planId={planId}
          planName={planName}
          currentEndDate={currentEndDate}
          currentDurationDays={currentDurationDays}
          agreedPriceMinor={agreedPriceMinor}
          onSuccess={() => setOpen(false)}
        />
      </Sheet>
    </>
  );
}
