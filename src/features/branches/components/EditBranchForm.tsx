"use client";

import { useActionState, useEffect, useRef } from "react";
import { updateBranch, type UpdateBranchState } from "@/features/branches/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";

const initialState: UpdateBranchState = { error: null };

export function EditBranchForm({
  branchId,
  defaultName,
  onSuccess,
}: {
  branchId: string;
  defaultName: string;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(updateBranch, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="branchId" value={branchId} />
      <input
        name="name"
        placeholder="Branch name *"
        defaultValue={defaultName}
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
  );
}
