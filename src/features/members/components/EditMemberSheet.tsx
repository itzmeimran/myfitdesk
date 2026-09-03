"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditMemberForm } from "./EditMemberForm";

export function EditMemberSheet({
  memberId,
  firstName,
  lastName,
  phone,
  email,
}: {
  memberId: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email: string | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex-shrink-0 border-[1.5px] border-ink px-3 py-2 text-[11px] font-bold text-ink hover:bg-ink hover:text-paper"
      >
        Edit
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Member" title="Edit member">
        <EditMemberForm
          memberId={memberId}
          firstName={firstName}
          lastName={lastName}
          phone={phone}
          email={email}
          onSuccess={() => setOpen(false)}
        />
      </Sheet>
    </>
  );
}
