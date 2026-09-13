"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { createPlanGroup, type GroupFormState } from "@/features/plans/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddIcon, GroupsIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const initialState: GroupFormState = { error: null };

/**
 * Creates a new plan group (Main Gym / Zumba / Cardio / …) — the top level
 * of the Groups -> Plans hierarchy. Every gym already has at least one
 * ("General", auto-created the first time it's needed — see
 * resolve_plan_group_id, migration 0067), so this only ever adds more.
 */
export function CreateGroupSheet() {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(createPlanGroup, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      setOpen(false);
    }
    wasPending.current = pending;
  }, [pending, state.error]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[42px] items-center justify-center gap-2 border-[1.5px] border-ink bg-transparent text-[12px] font-bold text-ink hover:bg-ink hover:text-paper"
      >
        <GroupsIcon size={ICON_SIZE.button} aria-hidden />
        New group
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Groups" title="Create a group">
        <form ref={formRef} action={formAction} className="flex flex-col gap-3">
          <input
            name="name"
            placeholder="Group name (e.g. Zumba, Cardio, Karate) *"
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
            <ButtonLabel icon={AddIcon} pending={pending}>
              {pending ? "Creating…" : "Create group"}
            </ButtonLabel>
          </button>
        </form>
      </Sheet>
    </>
  );
}
