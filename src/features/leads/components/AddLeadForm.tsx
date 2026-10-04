"use client";

import { useActionState, useEffect, useRef } from "react";
import { createLead, type LeadFormState } from "../actions";
import { LeadFieldset } from "./LeadFieldset";
import { Button } from "@/components/Button";
import { AddIcon, LeadsIcon, MembersIcon, WarningIcon } from "@/core/ui/icons";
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
            <Button
              variant="secondary"
              size="sm"
              icon={state.duplicate.kind === "member" ? MembersIcon : LeadsIcon}
              href={
                state.duplicate.kind === "member"
                  ? `/dashboard/members/${state.duplicate.id}`
                  : `/dashboard/leads/${state.duplicate.id}`
              }
              target="_blank"
            >
              {state.duplicate.kind === "member" ? "View member" : "View lead"}
            </Button>
            <Button
              variant="text"
              size="sm"
              icon={AddIcon}
              onClick={() => {
                if (confirmDuplicateRef.current) confirmDuplicateRef.current.value = "1";
                formRef.current?.requestSubmit();
              }}
            >
              Add anyway
            </Button>
          </div>
        </div>
      ) : null}

      <Button type="submit" variant="primary" fullWidth icon={AddIcon} pending={pending} pendingLabel="Adding…">
        Add lead
      </Button>
    </form>
  );
}
