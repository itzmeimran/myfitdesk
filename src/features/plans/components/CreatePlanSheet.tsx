"use client";

import { useState } from "react";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BTN_PRIMARY } from "@/core/ui/button-styles";
import { PlanFormDialog } from "./PlanFormDialog";
import type { PlanGroupRow } from "@/features/plans/queries";

/** The "Create plan" button plus the dialog it opens. */
export function CreatePlanSheet({
  groups,
  defaultGroupId,
  gstDefaultPercent,
  label = "Create plan",
}: {
  groups: PlanGroupRow[];
  defaultGroupId?: string;
  gstDefaultPercent: number | null;
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={BTN_PRIMARY}>
        <AddIcon size={ICON_SIZE.button} aria-hidden />
        {label}
      </button>

      <PlanFormDialog
        open={open}
        onClose={() => setOpen(false)}
        mode="create"
        groups={groups}
        gstDefaultPercent={gstDefaultPercent}
        initial={defaultGroupId ? { groupId: defaultGroupId } : undefined}
      />
    </>
  );
}
