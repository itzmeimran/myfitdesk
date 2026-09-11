"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EditExpenseForm } from "./EditExpenseForm";
import type { ExpenseRow } from "../queries";

export function EditExpenseSheet({ expense }: { expense: ExpenseRow }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Edit ${expense.category} expense`}
        className="flex h-8 w-8 flex-shrink-0 items-center justify-center text-mute hover:text-ink"
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Edit expense" title={expense.category}>
        <EditExpenseForm expense={expense} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
