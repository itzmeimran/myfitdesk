"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { RenewIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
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
            ? "flex min-h-[46px] w-full items-center justify-center gap-2 border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper"
            : "flex min-h-[40px] flex-1 items-center justify-center gap-2 border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
        }
      >
        <RenewIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Membership" title="Sell / renew membership">
        <SellMembershipForm memberId={memberId} plans={plans} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
