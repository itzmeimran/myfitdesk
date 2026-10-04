"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { AddTeamMemberForm } from "./AddTeamMemberForm";
import type { Database } from "@/core/db/database.types";
import styles from "./staff.module.css";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

export function AddTeamMemberSheet({ branches }: { branches: Branch[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${styles.btn} ${styles.primary}`}
      >
        <AddIcon size={ICON_SIZE.button} aria-hidden /> Add team member
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Team Access" title="Add team member">
        <AddTeamMemberForm branches={branches} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
