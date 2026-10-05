"use client";

import { Button } from "@/components/Button";
import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { RemoveMemberIcon, CancelIcon } from "@/core/ui/icons";
import { deleteMember, type DeleteMemberState } from "@/features/members/actions";
import { formatMinor } from "@/core/money/format";

const initialState: DeleteMemberState = { error: null };

export function DeleteMemberSheet({
  memberId,
  memberName,
  branchId,
  outstandingMinor = 0,
  currency = "INR",
  hideTrigger = false,
  open: openProp,
  onOpenChange,
}: {
  memberId: string;
  memberName: string;
  branchId: string;
  outstandingMinor?: number;
  currency?: string;
  /** Suppresses this component's own trigger button — for a caller (the
   * member detail page's "More" menu) that supplies its own trigger and
   * drives visibility through `open`/`onOpenChange` instead. */
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : internalOpen;
  const setOpen = (value: boolean) => {
    onOpenChange?.(value);
    if (!controlled) setInternalOpen(value);
  };
  const [state, formAction, pending] = useActionState(deleteMember, initialState);
  const router = useRouter();
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      // The member is gone from every read path once deleted_at is set, so
      // this detail page would 404 on its next load — leave it now.
      router.push(`/dashboard/members?branch=${branchId}`);
    }
    wasPending.current = pending;
  }, [pending, state.error, router, branchId]);

  return (
    <>
      {!hideTrigger ? (
        <Button variant="danger" icon={RemoveMemberIcon} onClick={() => setOpen(true)} className="flex-1">
          Archive member
        </Button>
      ) : null}

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Members" title="Archive member?">
        <p className="text-[12.5px] leading-relaxed text-mute">
          {memberName} will be removed from active lists, dues, reminders and scheduled communication.
          Their payment and membership history will be preserved and they can be restored later.
        </p>
        {outstandingMinor > 0 ? (
          <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2.5 text-[12px] leading-relaxed text-accent">
            This member has {formatMinor(outstandingMinor, currency)} outstanding. Archiving stops
            active reminders and removes the member from active dues while preserving history.
          </p>
        ) : null}

        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="memberId" value={memberId} />
          <input type="hidden" name="redirectTo" value={`/dashboard/members?branch=${branchId}`} />

          {state.error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {state.error}
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button variant="secondary" icon={CancelIcon} onClick={() => setOpen(false)} className="flex-1">
              Cancel
            </Button>
            <Button type="submit" variant="danger" icon={RemoveMemberIcon} pending={pending} pendingLabel="Archiving…" className="flex-1">
              Archive member
            </Button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
