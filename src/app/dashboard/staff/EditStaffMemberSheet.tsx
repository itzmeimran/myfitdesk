"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { EditStaffMemberForm } from "./EditStaffMemberForm";
import type { Database } from "@/core/db/database.types";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

export function EditStaffMemberSheet({
  membershipId,
  name,
  role,
  branchId,
  canRecordPayments,
  canEditPayments,
  canVoidPayments,
  branches,
}: {
  membershipId: string;
  name: string;
  role: "owner" | "staff" | "trainer";
  branchId: string | null;
  canRecordPayments: boolean;
  canEditPayments: boolean;
  canVoidPayments: boolean;
  branches: Branch[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="secondary" size="sm" icon={EditIcon} onClick={() => setOpen(true)}>
        Edit
      </Button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow={name} title="Edit role">
        <EditStaffMemberForm
          membershipId={membershipId}
          defaultRole={role}
          defaultBranchId={branchId}
          defaultCanRecordPayments={canRecordPayments}
          defaultCanEditPayments={canEditPayments}
          defaultCanVoidPayments={canVoidPayments}
          branches={branches}
          onSuccess={() => setOpen(false)}
        />
      </Sheet>
    </>
  );
}
