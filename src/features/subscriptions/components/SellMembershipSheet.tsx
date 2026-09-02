"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { SellMembershipForm } from "./SellMembershipForm";
import type { PlanRow } from "@/features/subscriptions/queries";

export function SellMembershipSheet({
  memberId,
  plans,
  label,
  variant = "primary",
}: {
  memberId: string;
  plans: PlanRow[];
  label: string;
  variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = useState(false);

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
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Membership" title="Sell / renew membership">
        <SellMembershipForm memberId={memberId} plans={plans} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
