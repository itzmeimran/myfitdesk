"use client";

import { Sheet } from "@/components/Sheet";
import { PlanForm, type PlanFormValues } from "./PlanForm";
import type { PlanGroupRow } from "@/features/plans/queries";

/**
 * The create / edit / duplicate plan dialog, controlled by whoever opens it —
 * the page header's button, a group's "Add plan" tile, a card's Edit and
 * Duplicate. The form inside only mounts while the dialog is open, so every
 * opening starts from its own `initial` values instead of whatever was left
 * in it last time.
 */
export function PlanFormDialog({
  open,
  onClose,
  mode,
  planId,
  groups,
  gstDefaultPercent,
  initial,
  eyebrow,
  title,
}: {
  open: boolean;
  onClose: () => void;
  mode: "create" | "edit";
  planId?: string;
  groups: PlanGroupRow[];
  gstDefaultPercent: number | null;
  initial?: Partial<PlanFormValues>;
  eyebrow?: string;
  title?: string;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      variant="dialog"
      eyebrow={eyebrow ?? (mode === "edit" ? "Edit plan" : "New plan")}
      title={title ?? (mode === "edit" ? "Edit plan" : "Create a plan")}
    >
      <PlanForm
        mode={mode}
        planId={planId}
        groups={groups}
        gstDefaultPercent={gstDefaultPercent}
        initial={initial}
        onSuccess={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}
