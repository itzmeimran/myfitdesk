"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditMemberForm } from "./EditMemberForm";
import { MemberAvatarUpload } from "./MemberAvatarUpload";
import { MemberIdCardUpload } from "./MemberIdCardUpload";
import { EditIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export function EditMemberSheet({
  memberId,
  firstName,
  lastName,
  phone,
  email,
  gender,
  whatsappOptOut,
  avatarUrl,
  idCardUrl,
  defaultOpen = false,
  hideTrigger = false,
  open: openProp,
  onOpenChange,
}: {
  memberId: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  gender?: "male" | "female" | null;
  whatsappOptOut?: boolean;
  avatarUrl: string | null;
  idCardUrl?: string | null;
  /** Opens the sheet immediately — the Members list's row menu links here
   * with `?edit=1` so "Edit" lands with the form already open instead of
   * just on the same page "View member" already does. */
  defaultOpen?: boolean;
  /** Suppresses this component's own trigger button — for a caller (the
   * member detail page's "More" menu) that supplies its own trigger and
   * drives visibility through `open`/`onOpenChange` instead. */
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : internalOpen;
  const setOpen = (value: boolean) => {
    onOpenChange?.(value);
    if (!controlled) setInternalOpen(value);
  };
  const fullName = `${firstName} ${lastName ?? ""}`.trim();

  return (
    <>
      {!hideTrigger ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="press-scale flex min-h-[46px] flex-1 items-center justify-center gap-2 border-[1.5px] border-line text-[12px] font-bold uppercase tracking-[0.06em] text-ink transition-colors hover:border-ink hover:bg-sand"
        >
          <EditIcon size={ICON_SIZE.button} aria-hidden />
          Edit details
        </button>
      ) : null}

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Member" title="Edit member">
        {/* Keyed on the member being edited, not just left to remount
            whenever the sheet opens — belt-and-suspenders against any
            uncontrolled `defaultValue` field (name/phone/email below,
            PhoneInputIN's own lazily-initialized digits) ever showing a
            stale or blank value if this tree is ever reused across two
            different members without a full unmount in between. Forcing a
            fresh instance per `memberId` makes every field's initial value
            unconditionally correct for whoever is actually being edited. */}
        <div key={memberId} className="contents">
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                Profile picture
              </span>
              <MemberAvatarUpload memberId={memberId} name={fullName || "?"} avatarUrl={avatarUrl} />
            </div>
            <div className="flex flex-col gap-1.5 border-t border-line pt-3.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">ID card</span>
              <MemberIdCardUpload memberId={memberId} idCardUrl={idCardUrl ?? null} />
            </div>
          </div>
          <EditMemberForm
            memberId={memberId}
            firstName={firstName}
            lastName={lastName}
            phone={phone}
            email={email}
            gender={gender}
            whatsappOptOut={whatsappOptOut}
            onSuccess={() => setOpen(false)}
          />
        </div>
      </Sheet>
    </>
  );
}
