"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { EditMemberForm } from "./EditMemberForm";
import { MemberAvatarUpload } from "./MemberAvatarUpload";
import { MemberIdCardUpload } from "./MemberIdCardUpload";
import { MemberEnrollmentField } from "@/features/smart-access/components/MemberEnrollmentField";
import { BiometricIcon, EditIcon } from "@/core/ui/icons";
import type { WhatsAppPermissionStatus } from "@/features/whatsapp/permission-status";

/** What Edit member needs for Smart Access: the ID, and where the member's Enroll screen lives. */
export type EditMemberEnrollment = {
  enrollmentId: string | null;
  /** The member's Enroll screen, which shows what is already enrolled and offers to re-enroll it. */
  enrollHref: string;
};

export function EditMemberSheet({
  memberId,
  firstName,
  lastName,
  phone,
  email,
  gender,
  whatsappOptOut,
  whatsappPermissionStatus,
  avatarUrl,
  idCardUrl,
  enrollment = null,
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
  whatsappPermissionStatus?: WhatsAppPermissionStatus;
  avatarUrl: string | null;
  idCardUrl?: string | null;
  /** Smart Access is active: show the eSSL enrollment ID control. Null hides
   * it entirely (Regular plan, or not yet activated). */
  enrollment?: EditMemberEnrollment | null;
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
        <Button variant="secondary" icon={EditIcon} onClick={() => setOpen(true)} className="flex-1">
          Edit details
        </Button>
      ) : null}

      {/* Keyed on the member being edited — belt-and-suspenders against any
          uncontrolled `defaultValue` field (name/phone/email below,
          PhoneInputIN's own lazily-initialized digits) ever showing a stale
          value if this were ever reused across two different members
          without a full unmount in between. Keying the Sheet itself (not a
          wrapping div) avoids a `display: contents` container around these
          inputs — WebKit has had real, documented bugs where form controls
          inside a `display: contents` ancestor misbehave. */}
      <Sheet
        key={memberId}
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="Member"
        title="Edit member"
      >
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
          {enrollment ? (
            <div className="flex flex-col gap-1.5 border-t border-line pt-3.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Device enrollment</span>
              <Button variant="secondary" icon={BiometricIcon} href={enrollment.enrollHref}>
                Face, fingerprint &amp; card
              </Button>
              <p className="text-[11.5px] leading-relaxed text-mute">
                See what is already enrolled and enroll or re-enroll it on the device.
              </p>
            </div>
          ) : null}
          {enrollment ? <MemberEnrollmentField memberId={memberId} enrollmentId={enrollment.enrollmentId} /> : null}
        </div>
        <EditMemberForm
          memberId={memberId}
          firstName={firstName}
          lastName={lastName}
          phone={phone}
          email={email}
          gender={gender}
          whatsappOptOut={whatsappOptOut}
          whatsappPermissionStatus={whatsappPermissionStatus}
          onSuccess={() => setOpen(false)}
        />
      </Sheet>
    </>
  );
}
