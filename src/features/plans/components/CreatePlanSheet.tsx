"use client";

import { useState } from "react";
import { AddIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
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
      <Button variant="primary" icon={AddIcon} onClick={() => setOpen(true)}>
        {label}
      </Button>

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
