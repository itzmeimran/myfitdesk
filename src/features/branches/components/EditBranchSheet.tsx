"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { EditBranchForm } from "./EditBranchForm";

export function EditBranchSheet({ branchId, name }: { branchId: string; name: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="text" fullWidth icon={EditIcon} onClick={() => setOpen(true)}>
        Rename
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={name} title="Rename branch">
        <EditBranchForm branchId={branchId} defaultName={name} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
