"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditStaffMemberForm } from "./EditStaffMemberForm";
import type { Database } from "@/core/db/database.types";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

export function EditStaffMemberSheet({
  membershipId,
  name,
  role,
  branchId,
  branches,
}: {
  membershipId: string;
  name: string;
  role: "owner" | "staff" | "trainer";
  branchId: string | null;
  branches: Branch[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex-shrink-0 border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-ink hover:text-ink active:scale-[0.97]"
      >
        Edit
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={name} title="Edit role">
        <EditStaffMemberForm
          membershipId={membershipId}
          defaultRole={role}
          defaultBranchId={branchId}
          branches={branches}
          onSuccess={() => setOpen(false)}
        />
      </Sheet>
    </>
  );
}
