"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { RecurringIcon } from "@/core/ui/icons";
import { Button, type ButtonStyleProps } from "@/components/Button";
import { RecurringExpenseForm } from "./RecurringExpenseForm";

export function RecurringExpenseSheet({
  label = "Add a recurring expense",
  variant = "secondary",
  size,
  fullWidth,
  className,
}: ButtonStyleProps & {
  label?: string;
} = {}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} fullWidth={fullWidth} className={className} icon={RecurringIcon} onClick={() => setOpen(true)}>
        {label}
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New recurring expense" title="Recurring expense">
        <RecurringExpenseForm onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
