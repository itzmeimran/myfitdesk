"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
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
      <Button variant="secondary" fullWidth icon={EditIcon} onClick={() => setOpen(true)}>
        Edit lead
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Edit lead" title={lead.name}>
        <EditLeadForm lead={lead} plans={plans} staff={staff} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
