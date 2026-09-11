"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EditLeadForm } from "./EditLeadForm";
import type { LeadRow } from "../queries";

export function EditLeadSheet({
  lead,
  plans,
  staff,
}: {
  lead: LeadRow;
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[38px] items-center gap-1.5 border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-ink hover:text-ink"
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
        Edit
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Edit lead" title={lead.name}>
        <EditLeadForm lead={lead} plans={plans} staff={staff} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
