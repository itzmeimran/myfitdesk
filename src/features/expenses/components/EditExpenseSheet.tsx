"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EditExpenseForm } from "./EditExpenseForm";
import type { ExpenseRow } from "../queries";
import type { SearchableSelectOption } from "@/components/SearchableSelect";

export function EditExpenseSheet({
  expense,
  className = "flex h-9 w-9 flex-shrink-0 items-center justify-center border-[1.5px] border-transparent text-mute2 transition-colors hover:border-line hover:text-ink md:h-8 md:w-8",
  staffOptions,
  receiptUrl,
}: {
  expense: ExpenseRow;
  className?: string;
  staffOptions: SearchableSelectOption[];
  receiptUrl: string | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Edit ${expense.category} expense`}
        className={className}
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Edit expense" title={expense.category}>
        <EditExpenseForm
          expense={expense}
          onSuccess={() => setOpen(false)}
          staffOptions={staffOptions}
          receiptUrl={receiptUrl}
        />
      </Sheet>
    </>
  );
}
