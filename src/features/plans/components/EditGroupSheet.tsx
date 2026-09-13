"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { updatePlanGroup, archivePlanGroup, unarchivePlanGroup, type GroupFormState } from "@/features/plans/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SubmitButton } from "@/components/SubmitButton";
import { SaveIcon, EditIcon, ArchiveIcon, UnarchiveIcon } from "@/core/ui/icons";

const initialState: GroupFormState = { error: null };

export function EditGroupSheet({
  groupId,
  name,
  status,
  isDefault,
}: {
  groupId: string;
  name: string;
  status: "active" | "archived";
  isDefault: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(updatePlanGroup, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      setOpen(false);
    }
    wasPending.current = pending;
  }, [pending, state.error]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute transition hover:text-ink"
      >
        <EditIcon size={12} aria-hidden />
        Edit group
      </button>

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

        {!isDefault ? (
          <form action={status === "archived" ? unarchivePlanGroup : archivePlanGroup} className="mt-3">
            <input type="hidden" name="groupId" value={groupId} />
            <SubmitButton
              icon={status === "archived" ? UnarchiveIcon : ArchiveIcon}
              pendingLabel={status === "archived" ? "Unarchiving…" : "Archiving…"}
              className="flex w-full items-center justify-center gap-2 border-[1.5px] border-line py-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
            >
              {status === "archived" ? "Unarchive group" : "Archive group"}
            </SubmitButton>
          </form>
        ) : (
          <p className="mt-3 text-[11px] text-mute">
            This is the default group — every plan starts here unless moved to another group. It can&apos;t
            be archived.
          </p>
        )}
      </Sheet>
    </>
  );
}
