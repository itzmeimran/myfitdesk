"use client";

import { useState } from "react";
import { PlanFormDialog } from "./PlanFormDialog";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { PlanGroupRow } from "@/features/plans/queries";

/** The dashed "Add plan to {group}" tile at the end of a group's cards —
 * opens the create dialog with that group already chosen. */
export function AddPlanTile({
  group,
  groups,
  gstDefaultPercent,
}: {
  group: PlanGroupRow;
  groups: PlanGroupRow[];
  gstDefaultPercent: number | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press-scale flex min-h-[120px] flex-col items-center justify-center gap-2 border-[1.5px] border-dashed border-mute3 px-4 py-6 text-center text-mute transition-colors hover:border-ink hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        <AddIcon size={ICON_SIZE.nav} aria-hidden />
        <span className="flex flex-col text-[11.5px] font-semibold leading-snug">
          <span>Add plan to</span>
          <span className="max-w-[16ch] truncate">{group.name}</span>
        </span>
      </button>

      <PlanFormDialog
        open={open}
        onClose={() => setOpen(false)}
        mode="create"
        groups={groups}
        gstDefaultPercent={gstDefaultPercent}
        initial={{ groupId: group.id }}
      />
    </>
  );
}
