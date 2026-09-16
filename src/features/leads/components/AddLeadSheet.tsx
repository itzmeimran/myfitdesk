"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { AddLeadForm } from "./AddLeadForm";

export function AddLeadSheet({
  plans,
  staff,
  label = "Add a lead",
  className = "press-scale flex min-h-[44px] items-center justify-center gap-2 border-[1.5px] border-ink bg-transparent text-[12.5px] font-bold text-ink transition-colors hover:bg-ink hover:text-paper",
}: {
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <AddIcon size={ICON_SIZE.button} aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New lead" title="Add a lead">
        <AddLeadForm plans={plans} staff={staff} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
