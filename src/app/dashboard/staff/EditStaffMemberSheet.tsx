"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EditStaffMemberForm } from "./EditStaffMemberForm";
import type { Database } from "@/core/db/database.types";
import styles from "./staff.module.css";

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
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${styles.btn} ${styles.ghost}`}
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
        Edit
      </button>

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
