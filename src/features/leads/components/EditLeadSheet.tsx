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
        className="press-scale flex min-h-[46px] w-full items-center justify-center gap-2 border-[1.5px] border-line text-[12px] font-bold uppercase tracking-[0.06em] text-ink transition-colors hover:border-ink hover:bg-sand"
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
        Edit lead
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Edit lead" title={lead.name}>
        <EditLeadForm lead={lead} plans={plans} staff={staff} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
