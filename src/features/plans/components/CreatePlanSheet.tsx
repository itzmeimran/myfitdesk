"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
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
        className="flex min-h-[46px] items-center justify-center gap-2 border-[1.5px] border-ink bg-transparent text-[12.5px] font-bold text-ink hover:bg-ink hover:text-paper"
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
