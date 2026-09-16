"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EditBranchForm } from "./EditBranchForm";

export function EditBranchSheet({ branchId, name }: { branchId: string; name: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press-scale flex min-h-[44px] items-center justify-center gap-2 border-none text-[11.5px] font-bold text-mute transition-colors hover:bg-sand hover:text-ink"
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
        Rename
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={name} title="Rename branch">
        <EditBranchForm branchId={branchId} defaultName={name} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
