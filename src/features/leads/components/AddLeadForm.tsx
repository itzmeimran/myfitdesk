"use client";

import { useActionState, useEffect, useRef } from "react";
import { createLead, type LeadFormState } from "../actions";
import { LeadFieldset } from "./LeadFieldset";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddIcon, WarningIcon } from "@/core/ui/icons";
import { BTN_PRIMARY } from "@/core/ui/button-styles";
import { LEAD_STATUS_LABEL } from "../labels";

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
  const confirmDuplicateRef = useRef<HTMLInputElement>(null);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error && !state.duplicate) {
      formRef.current?.reset();
      onSuccess?.();
    }
    // A fresh submit (not the "Add anyway" resubmit) always starts
    // unconfirmed — imperative, not React state, so the flag reaches the
    // DOM before `requestSubmit()` fires synchronously below (a
    // React-state-driven `value` wouldn't re-render in time).
    if (confirmDuplicateRef.current) confirmDuplicateRef.current.value = "0";
    wasPending.current = pending;
  }, [pending, state.error, state.duplicate, onSuccess]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <LeadFieldset plans={plans} staff={staff} />
      <input ref={confirmDuplicateRef} type="hidden" name="confirmDuplicate" defaultValue="0" />

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      {state.duplicate ? (
        <div className="flex flex-col gap-2 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5 text-[12px] text-accent">
          <div className="flex items-start gap-2">
            <WarningIcon size={15} className="mt-0.5 flex-shrink-0" aria-hidden />
            <p className="font-medium">
              {state.duplicate.kind === "member"
                ? "This phone number or email belongs to an existing member."
                : `A lead with this phone number or email already exists${
                    state.duplicate.status ? ` (${LEAD_STATUS_LABEL[state.duplicate.status]})` : ""
                  }.`}
              {" "}
              <span className="font-bold">{state.duplicate.label}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={
                state.duplicate.kind === "member"
                  ? `/dashboard/members/${state.duplicate.id}`
                  : `/dashboard/leads/${state.duplicate.id}`
              }
              target="_blank"
              rel="noreferrer"
              className="press-scale flex min-h-[36px] items-center justify-center border-[1.5px] border-accent px-3 text-[11px] font-bold uppercase tracking-[0.06em] text-accent transition-colors hover:bg-accent hover:text-paper"
            >
              {state.duplicate.kind === "member" ? "View member" : "View lead"}
            </a>
            <button
              type="button"
              onClick={() => {
                if (confirmDuplicateRef.current) confirmDuplicateRef.current.value = "1";
                formRef.current?.requestSubmit();
              }}
              className="press-scale flex min-h-[36px] items-center justify-center px-3 text-[11px] font-bold uppercase tracking-[0.06em] text-accent underline transition-colors hover:text-ink"
            >
              Add anyway
            </button>
          </div>
        </div>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className={`${BTN_PRIMARY} w-full min-h-[46px] py-3 text-[12px] uppercase tracking-[0.12em]`}
      >
        <ButtonLabel icon={AddIcon} pending={pending}>
          {pending ? "Adding…" : "Add lead"}
        </ButtonLabel>
      </button>
    </form>
  );
}
