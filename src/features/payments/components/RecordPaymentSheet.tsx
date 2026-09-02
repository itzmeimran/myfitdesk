"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { RecordPaymentForm } from "./RecordPaymentForm";
import type { SubscriptionRow } from "@/features/subscriptions/queries";

export function RecordPaymentSheet({
  memberId,
  subscriptions,
}: {
  memberId: string;
  subscriptions: SubscriptionRow[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-[40px] flex-1 border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
      >
        Record a payment
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Payment" title="Record a payment">
        <RecordPaymentForm memberId={memberId} subscriptions={subscriptions} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
