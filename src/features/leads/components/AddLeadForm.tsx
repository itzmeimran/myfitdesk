"use client";

import { useActionState, useEffect, useRef } from "react";
import { createLead, type LeadFormState } from "../actions";
import { LeadFieldset } from "./LeadFieldset";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddIcon } from "@/core/ui/icons";

const initialState: LeadFormState = { error: null };

export function AddLeadForm({
  plans,
  staff,
  onSuccess,
}: {
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(createLead, initialState);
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
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <LeadFieldset plans={plans} staff={staff} />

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
          {pending ? "Adding…" : "Add lead"}
        </ButtonLabel>
      </button>
    </form>
  );
}
