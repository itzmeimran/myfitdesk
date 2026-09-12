"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { RecurringIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { RecurringExpenseForm } from "./RecurringExpenseForm";

export function RecurringExpenseSheet({
  label = "Add a recurring expense",
  className = "flex min-h-[42px] items-center justify-center gap-2 border-[1.5px] border-line bg-transparent text-[11.5px] font-bold text-ink hover:border-ink",
}: {
  label?: string;
  className?: string;
} = {}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className}
      >
        <RecurringIcon size={ICON_SIZE.button} aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New recurring expense" title="Recurring expense">
        <RecurringExpenseForm onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
