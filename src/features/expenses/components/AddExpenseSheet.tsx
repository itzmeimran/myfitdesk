"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { AddExpenseForm } from "./AddExpenseForm";

export function AddExpenseSheet() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[46px] items-center justify-center gap-2 border-[1.5px] border-ink bg-transparent text-[12.5px] font-bold text-ink hover:bg-ink hover:text-paper"
      >
        <AddIcon size={ICON_SIZE.button} aria-hidden />
        Record an expense
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New expense" title="Record an expense">
        <AddExpenseForm onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
