"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { RenewIcon, type IconType } from "@/core/ui/icons";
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
      {variant === "primary" ? (
        <Button variant="primary" fullWidth icon={Icon} onClick={() => setOpen(true)}>
          {label}
        </Button>
      ) : variant === "secondary" ? (
        <Button variant="secondary" icon={Icon} onClick={() => setOpen(true)} className="flex-1">
          {label}
        </Button>
      ) : (
        <Button variant="text" size="sm" icon={Icon} onClick={() => setOpen(true)}>
          {label}
        </Button>
      )}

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
