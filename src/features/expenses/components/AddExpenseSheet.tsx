"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { Button, type ButtonStyleProps } from "@/components/Button";
import { AddExpenseForm } from "./AddExpenseForm";
import type { SearchableSelectOption } from "@/components/SearchableSelect";

export function AddExpenseSheet({
  label = "Record an expense",
  variant = "secondary",
  size,
  fullWidth,
  className,
  staffOptions,
}: ButtonStyleProps & {
  label?: string;
  staffOptions: SearchableSelectOption[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} className={className} icon={AddIcon} onClick={() => setOpen(true)}>
        {label}
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New expense" title="Record an expense">
        <AddExpenseForm onSuccess={() => setOpen(false)} staffOptions={staffOptions} />
      </Sheet>
    </>
  );
}
