"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RemoveMemberIcon, CancelIcon, DeleteIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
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
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="press-scale flex min-h-[46px] flex-1 items-center justify-center gap-2 border-[1.5px] border-accent/40 text-[12px] font-bold uppercase tracking-[0.06em] text-accent transition-colors hover:bg-accent/8"
        >
          <RemoveMemberIcon size={ICON_SIZE.button} aria-hidden />
          Archive member
        </button>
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

          {state.error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {state.error}
            </p>
          ) : null}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex flex-1 items-center justify-center gap-2 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
            >
              <CancelIcon size={ICON_SIZE.button} aria-hidden />
              Cancel
            </button>
            <button
              type="submit"
              disabled={pending}
              className="flex flex-1 items-center justify-center border-[1.5px] border-accent bg-transparent py-3 text-[12.5px] font-bold text-accent hover:bg-accent hover:text-paper disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={DeleteIcon} pending={pending}>
                {pending ? "Archiving…" : "Archive member"}
              </ButtonLabel>
            </button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
