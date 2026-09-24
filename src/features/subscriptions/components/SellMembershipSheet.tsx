"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { RenewIcon, type IconType } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { SellMembershipForm } from "./SellMembershipForm";
import type { PlanRow } from "@/features/subscriptions/queries";

export function SellMembershipSheet({
  memberId,
  plans,
  label,
  variant = "primary",
  icon: Icon = RenewIcon,
  eyebrow = "Membership",
  title = "Sell / renew membership",
  currentPlanId = null,
  currentPlanName = null,
  currentPlanDetail = null,
  defaultStartDate = null,
  chainedFromEndDate = null,
  submitLabel,
  pendingLabel,
}: {
  memberId: string;
  plans: PlanRow[];
  label: string;
  variant?: "primary" | "secondary" | "link";
  icon?: IconType;
  eyebrow?: string;
  title?: string;
  /** Passed straight through to SellMembershipForm — see its own doc
   * comment. Set by the "Change plan" call site so the sheet excludes and
   * displays the member's current plan; left unset for a first-time sale. */
  currentPlanId?: string | null;
  currentPlanName?: string | null;
  currentPlanDetail?: string | null;
  /** See SellMembershipForm — the resolved chain start, so a sale over a
   * live term stops defaulting to today. */
  defaultStartDate?: string | null;
  chainedFromEndDate?: string | null;
  submitLabel?: string;
  pendingLabel?: string;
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
            : variant === "secondary"
              ? "flex min-h-[40px] flex-1 items-center justify-center gap-2 border-[1.5px] border-ink bg-transparent text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
              : "flex items-center gap-1.5 text-[11px] font-bold text-accent hover:text-ink"
        }
      >
        <Icon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={eyebrow} title={title}>
        <SellMembershipForm
          memberId={memberId}
          plans={plans}
          onSuccess={() => setOpen(false)}
          currentPlanId={currentPlanId}
          currentPlanName={currentPlanName}
          currentPlanDetail={currentPlanDetail}
          defaultStartDate={defaultStartDate}
          chainedFromEndDate={chainedFromEndDate}
          submitLabel={submitLabel}
          pendingLabel={pendingLabel}
        />
      </Sheet>
    </>
  );
}
