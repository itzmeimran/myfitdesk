"use client";

import { useActionState, useEffect, useRef } from "react";
import { updateLead, type LeadFormState } from "../actions";
import { LeadFieldset } from "./LeadFieldset";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";
import type { LeadRow } from "../queries";

const initialState: LeadFormState = { error: null };

export function EditLeadForm({
  lead,
  plans,
  staff,
  onSuccess,
}: {
  lead: LeadRow;
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(updateLead, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="leadId" value={lead.id} />
      <LeadFieldset
        plans={plans}
        staff={staff}
        defaults={{
          name: lead.name,
          phone: lead.phone_e164 ?? "",
          email: lead.email ?? "",
          age: lead.age !== null ? String(lead.age) : "",
          gender: lead.gender ?? "",
          source: lead.source,
          interestedPlanId: lead.interested_plan_id ?? "",
          interestedService: lead.interested_service ?? "",
          assignedStaffId: lead.assigned_staff_id ?? "",
          expectedJoiningDate: lead.expected_joining_date ?? "",
          followUpDate: lead.follow_up_date ?? "",
          notes: lead.notes ?? "",
        }}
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
