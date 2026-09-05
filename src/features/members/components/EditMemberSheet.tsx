"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditMemberForm } from "./EditMemberForm";
import { MemberAvatarUpload } from "./MemberAvatarUpload";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export function EditMemberSheet({
  memberId,
  organizationId,
  firstName,
  lastName,
  phone,
  email,
  avatarUrl,
}: {
  memberId: string;
  organizationId: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
}) {
  const [open, setOpen] = useState(false);
  const fullName = `${firstName} ${lastName ?? ""}`.trim();

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex flex-shrink-0 items-center gap-2 border-[1.5px] border-ink px-3 py-2 text-[11px] font-bold text-ink hover:bg-ink hover:text-paper"
      >
        <EditIcon size={ICON_SIZE.button} aria-hidden />
        Edit
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Member" title="Edit member">
        <MemberAvatarUpload
          memberId={memberId}
          organizationId={organizationId}
          name={fullName || "?"}
          avatarUrl={avatarUrl}
        />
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
