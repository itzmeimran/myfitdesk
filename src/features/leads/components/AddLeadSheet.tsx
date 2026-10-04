"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { Button, type ButtonStyleProps } from "@/components/Button";
import { AddLeadForm } from "./AddLeadForm";

export function AddLeadSheet({
  plans,
  staff,
  label = "Add a lead",
  variant = "secondary",
  size,
  fullWidth,
  className,
}: ButtonStyleProps & {
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} className={className} icon={AddIcon} onClick={() => setOpen(true)}>
        {label}
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New lead" title="Add a lead">
        <AddLeadForm plans={plans} staff={staff} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
