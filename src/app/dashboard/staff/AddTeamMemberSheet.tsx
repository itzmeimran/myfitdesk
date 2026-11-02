"use client";

import { Button } from "@/components/Button";
import { AddMemberIcon } from "@/core/ui/icons";
import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { AddTeamMemberForm } from "./AddTeamMemberForm";
import type { Database } from "@/core/db/database.types";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

export function AddTeamMemberSheet({ branch }: { branch: Pick<Branch, "id" | "name"> | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" icon={AddMemberIcon} onClick={() => setOpen(true)}>
        Add team member
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Team Access" title="Add team member">
        <AddTeamMemberForm branch={branch} onSuccess={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
