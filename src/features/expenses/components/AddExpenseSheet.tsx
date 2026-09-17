"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { AddExpenseForm } from "./AddExpenseForm";
import type { SearchableSelectOption } from "@/components/SearchableSelect";

export function AddExpenseSheet({
  label = "Record an expense",
  className = "flex min-h-[46px] items-center justify-center gap-2 border-[1.5px] border-ink bg-transparent text-[12.5px] font-bold text-ink hover:bg-ink hover:text-paper",
  staffOptions,
}: {
  label?: string;
  className?: string;
  staffOptions: SearchableSelectOption[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className}
      >
        <AddIcon size={ICON_SIZE.button} aria-hidden />
        {label}
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New expense" title="Record an expense">
        <AddExpenseForm onSuccess={() => setOpen(false)} staffOptions={staffOptions} />
      </Sheet>
    </>
  );
}
