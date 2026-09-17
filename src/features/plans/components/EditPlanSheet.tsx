"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BTN_SECONDARY_SM } from "@/core/ui/button-styles";
import { EditPlanForm } from "./EditPlanForm";
import type { PlanGroupRow } from "@/features/plans/queries";

export function EditPlanSheet({
  planId,
  groups,
  groupId,
  name,
  durationDays,
  priceRupees,
  gstEnabled,
  gstPercent,
}: {
  planId: string;
  groups: PlanGroupRow[];
  groupId: string;
  name: string;
  durationDays: number;
  priceRupees: string;
  gstEnabled: boolean;
  gstPercent: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={BTN_SECONDARY_SM}
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
        Edit
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={name} title="Edit plan">
        <EditPlanForm
          planId={planId}
          groups={groups}
          defaultGroupId={groupId}
          defaultName={name}
          defaultDurationDays={durationDays}
          defaultPriceRupees={priceRupees}
          defaultGstEnabled={gstEnabled}
          defaultGstPercent={gstPercent}
          onSuccess={() => setOpen(false)}
        />
      </Sheet>
    </>
  );
}
