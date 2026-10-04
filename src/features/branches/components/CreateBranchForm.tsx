"use client";

import { Button } from "@/components/Button";
import { useActionState, useEffect, useRef } from "react";
import { createBranch, type CreateBranchState } from "@/features/branches/actions";
import { AddIcon } from "@/core/ui/icons";

const initialState: CreateBranchState = { error: null };

export function CreateBranchForm({ onSuccess }: { onSuccess?: () => void } = {}) {
  const [state, formAction, pending] = useActionState(createBranch, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form
      ref={formRef}
      action={formAction}
      className="flex flex-col gap-3"
    >
      <input
        name="name"
        placeholder="Branch name *"
        required
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" variant="primary" fullWidth icon={AddIcon} pending={pending} pendingLabel="Adding…">Add branch</Button>
    </form>
  );
}
