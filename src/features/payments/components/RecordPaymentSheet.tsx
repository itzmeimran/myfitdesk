"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { CardIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { RecordPaymentForm } from "./RecordPaymentForm";
import type { SubscriptionRow } from "@/features/subscriptions/queries";

export function RecordPaymentSheet({
  memberId,
  subscriptions,
  label = "Record a payment",
  variant = "secondary",
}: {
  memberId: string;
  subscriptions: SubscriptionRow[];
  label?: string;
  variant?: "primary" | "secondary" | "link";
}) {
  const [open, setOpen] = useState(false);
  const className =
    variant === "primary"
      ? "min-h-[46px] w-full border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
      : variant === "secondary"
        ? "min-h-[40px] flex-1 border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
        : "flex-shrink-0 text-[11px] font-bold text-accent";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex items-center justify-center gap-2 ${className}`}
      >
        <CardIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Payment" title="Record a payment">
        <RecordPaymentForm memberId={memberId} subscriptions={subscriptions} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
