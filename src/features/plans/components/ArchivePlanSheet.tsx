"use client";

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Sheet } from "@/components/Sheet";
import { ButtonLabel } from "@/components/ButtonLabel";
import { archivePlan } from "@/features/plans/actions";
import { ArchiveIcon, CancelIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * Archiving is the one destructive-*feeling* plan action (it stops the plan
 * being offered to new members, though nothing is deleted — see
 * `archivePlan`), so it asks first. Unarchiving just re-offers the plan and
 * needs no confirmation.
 *
 * `archivePlan` is a plain void server action, so there is no returned state
 * to key a close-the-sheet effect off; `ArchiveSubmit` watches its own
 * `useFormStatus().pending` go true -> false instead and closes once the
 * mutation and its `revalidatePath` have settled.
 */
export function ArchivePlanSheet({
  planId,
  planName,
  open,
  onClose,
}: {
  planId: string;
  planName: string;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} eyebrow={planName} title="Archive this plan?">
      <p className="text-[12.5px] leading-relaxed text-mute">
        Archiving this plan prevents it from being assigned to new members. Existing members using
        this plan will not be affected — their membership and payment history stays exactly as it
        is.
      </p>

      <form action={archivePlan} className="mt-3 flex gap-2">
        <input type="hidden" name="planId" value={planId} />
        <button
          type="button"
          onClick={onClose}
          className="flex flex-1 items-center justify-center gap-2 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
        >
          <CancelIcon size={ICON_SIZE.button} aria-hidden />
          Cancel
        </button>
        <ArchiveSubmit onDone={onClose} />
      </form>
    </Sheet>
  );
}

function ArchiveSubmit({ onDone }: { onDone: () => void }) {
  const { pending } = useFormStatus();
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) onDone();
    wasPending.current = pending;
  }, [pending, onDone]);

  return (
    <button
      type="submit"
      disabled={pending}
      className="flex flex-1 items-center justify-center border-[1.5px] border-accent bg-transparent py-3 text-[12.5px] font-bold text-accent hover:bg-accent hover:text-paper disabled:pointer-events-none disabled:opacity-60"
    >
      <ButtonLabel icon={ArchiveIcon} pending={pending}>
        {pending ? "Archiving…" : "Archive plan"}
      </ButtonLabel>
    </button>
  );
}
