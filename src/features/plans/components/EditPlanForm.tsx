"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { updatePlan, type UpdatePlanState } from "@/features/plans/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { Select } from "@/components/Select";
import { SaveIcon } from "@/core/ui/icons";
import type { PlanGroupRow } from "@/features/plans/queries";

const initialState: UpdatePlanState = { error: null };

export function EditPlanForm({
  planId,
  groups,
  defaultGroupId,
  defaultName,
  defaultDurationDays,
  defaultPriceRupees,
  defaultGstEnabled,
  defaultGstPercent,
  onSuccess,
}: {
  planId: string;
  groups: PlanGroupRow[];
  defaultGroupId: string;
  defaultName: string;
  defaultDurationDays: number;
  defaultPriceRupees: string;
  defaultGstEnabled: boolean;
  defaultGstPercent: string;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(updatePlan, initialState);
  const wasPending = useRef(false);
  const [gstEnabled, setGstEnabled] = useState(defaultGstEnabled);
  // The plan's own current group must always be selectable even if it has
  // since been archived — otherwise editing anything else about the plan
  // would force moving it out of an archived group as a side effect.
  const selectableGroups = groups.filter((g) => g.status === "active" || g.id === defaultGroupId);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="planId" value={planId} />
      <input
        name="name"
        placeholder="Plan name (e.g. Monthly, Quarterly) *"
        defaultValue={defaultName}
        required
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />
      <Select
        name="groupId"
        options={selectableGroups.map((g) => ({
          value: g.id,
          label: g.status === "archived" ? `${g.name} (archived)` : g.name,
        }))}
        defaultValue={defaultGroupId}
        placeholder="Choose a group"
        required
        requiredMessage="Choose a group."
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px]"
      />
      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="durationDays"
          type="number"
          min="1"
          placeholder="Duration (days) *"
          defaultValue={defaultDurationDays}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <input
          name="priceRupees"
          placeholder="Price (₹) *"
          defaultValue={defaultPriceRupees}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </div>

      <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 text-[12.5px] font-bold">
        <input
          type="checkbox"
          name="gstEnabled"
          defaultChecked={defaultGstEnabled}
          onChange={(e) => setGstEnabled(e.target.checked)}
          className="h-4 w-4"
        />
        Apply GST to this plan
      </label>
      {gstEnabled ? (
        <input
          name="gstPercent"
          type="number"
          step="0.01"
          min="0"
          max="100"
          placeholder="GST % (blank uses the gym's default)"
          defaultValue={defaultGstPercent}
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      ) : null}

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
