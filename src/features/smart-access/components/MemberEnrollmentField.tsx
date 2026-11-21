"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { BiometricIcon, UnlinkIcon } from "@/core/ui/icons";
import { unlinkMemberEnrollment } from "../actions";

/** Device-specific replacement lives in DeviceEnrollmentSection; this removes only
 * the legacy saved reference after every physical device identity is gone. */
export function MemberEnrollmentField({ memberId, enrollmentId }: { memberId: string; enrollmentId: string | null }) {
  const router = useRouter();
  const [linked, setLinked] = useState(Boolean(enrollmentId));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startUnlink] = useTransition();
  if (!linked) return null;
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-3.5">
      <Button variant="text" size="sm" icon={UnlinkIcon} onClick={() => setConfirmOpen(true)} className="w-fit">
        Unlink saved ID
      </Button>
      {error ? <p role="alert" className="text-[11.5px] font-medium text-accent">{error}</p> : null}
      <ConfirmSheet open={confirmOpen} onClose={() => setConfirmOpen(false)} eyebrow="Smart Access"
        title="Unlink the saved ID?" confirmLabel="Unlink" pendingLabel="Unlinking…" tone="danger" icon={UnlinkIcon} pending={pending}
        onConfirm={() => startUnlink(async () => {
          const result = await unlinkMemberEnrollment(memberId);
          setError(result.error);
          if (!result.error) { setLinked(false); setConfirmOpen(false); router.refresh(); }
        })}>
        <p className="flex gap-2 text-[12.5px] leading-relaxed text-ink">
          <BiometricIcon size={16} aria-hidden className="mt-0.5 flex-shrink-0 text-mute" />
          This removes only the legacy saved reference. MyFitDesk will refuse while the member still exists on any device; use Device enrollment to remove each old ID with verification first. Past attendance remains on the member&rsquo;s profile.
        </p>
      </ConfirmSheet>
    </div>
  );
}
