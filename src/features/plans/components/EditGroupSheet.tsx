"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { updatePlanGroup, type GroupFormState } from "@/features/plans/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon, EditIcon } from "@/core/ui/icons";

const initialState: GroupFormState = { error: null };

/**
 * Renames a group. Archive/unarchive lives one level up, in
 * `GroupActionsMenu` — the group header's own "⋯" menu — rather than inside
 * this sheet, so the action isn't offered twice for the same group.
 */
export function EditGroupSheet({
  groupId,
  name,
  hideTrigger = false,
  open: openProp,
  onOpenChange,
}: {
  groupId: string;
  name: string;
  /** Suppresses this component's own trigger button — for a caller
   * (`GroupActionsMenu`) that supplies its own trigger and drives visibility
   * through `open`/`onOpenChange` instead. */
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
  const [state, formAction, pending] = useActionState(updatePlanGroup, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      setOpen(false);
    }
    wasPending.current = pending;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, state.error]);

  return (
    <>
      {!hideTrigger ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute transition hover:text-ink"
        >
          <EditIcon size={12} aria-hidden />
          Edit group
        </button>
      ) : null}

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Group" title={name}>
        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="groupId" value={groupId} />
          <input
            name="name"
            placeholder="Group name *"
            defaultValue={name}
            required
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
          {state.error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {state.error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={pending}
            className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
          >
            <ButtonLabel icon={SaveIcon} pending={pending}>
              {pending ? "Saving…" : "Save changes"}
            </ButtonLabel>
          </button>
        </form>
      </Sheet>
    </>
  );
}
