"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { AddTeamMemberForm } from "./AddTeamMemberForm";
import type { Database } from "@/core/db/database.types";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

export function AddTeamMemberSheet({ branches }: { branches: Branch[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center justify-center gap-2 bg-ink px-4 py-3 text-[11px] font-bold uppercase tracking-[0.11em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98]"
      >
        <AddIcon size={ICON_SIZE.button} aria-hidden /> Add Team Member
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Team Access" title="Add team member">
        <AddTeamMemberForm branches={branches} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
