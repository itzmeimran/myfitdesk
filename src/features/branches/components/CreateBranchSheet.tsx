"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { CreateBranchForm } from "./CreateBranchForm";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export function CreateBranchSheet() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press-scale flex min-h-[44px] flex-shrink-0 items-center justify-center gap-2 border-none bg-hi px-4 text-[12.5px] font-bold text-ink transition-colors hover:bg-ink hover:text-hi"
      >
        <AddIcon size={ICON_SIZE.button} aria-hidden />
        Add branch
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New branch" title="Add a branch">
        <CreateBranchForm onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
