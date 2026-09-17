"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BTN_PRIMARY } from "@/core/ui/button-styles";
import { CreatePlanForm } from "./CreatePlanForm";
import type { PlanGroupRow } from "@/features/plans/queries";

export function CreatePlanSheet({
  groups,
  defaultGroupId,
  label = "Create a plan",
}: {
  groups: PlanGroupRow[];
  defaultGroupId?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={BTN_PRIMARY}
      >
        <AddIcon size={ICON_SIZE.button} aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New plan" title="Create a plan">
        <CreatePlanForm groups={groups} defaultGroupId={defaultGroupId} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
