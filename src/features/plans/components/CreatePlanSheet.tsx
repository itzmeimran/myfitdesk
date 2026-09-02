"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { CreatePlanForm } from "./CreatePlanForm";

export function CreatePlanSheet() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-[46px] border-[1.5px] border-ink bg-transparent text-[12.5px] font-bold text-ink hover:bg-ink hover:text-paper"
      >
        + Create a plan
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="New plan" title="Create a plan">
        <CreatePlanForm onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
