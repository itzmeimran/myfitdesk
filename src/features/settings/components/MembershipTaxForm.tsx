"use client";

import { useActionState, useState } from "react";
import {
  updateGstSettings,
  updateMembershipPolicy,
  type UpdateMembershipPolicyState,
} from "@/features/settings/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Toggle } from "@/components/Toggle";
import { SaveIcon } from "@/core/ui/icons";
import { errorBox, fieldHint, fieldInput, fieldLabel, okText, primaryButton } from "./styles";

type State = UpdateMembershipPolicyState;

const GRACE_OPTIONS = [
  { value: "0", label: "None" },
  { value: "3", label: "3 days" },
  { value: "7", label: "7 days" },
];
const WEEK_START_OPTIONS = [
  { value: "Monday", label: "Monday" },
  { value: "Sunday", label: "Sunday" },
];

/**
 * Membership policy (grace days, week start) and the gym's default GST rate,
 * saved with one button. They live on the same `organizations` row but have
 * always been two actions with their own validation and revalidation, so this
 * calls both in order rather than merging them: a failure in either is
 * reported by name, and the policy half is never lost to a GST error.
 */
async function saveAll(_prev: State, formData: FormData): Promise<State> {
  const policy = await updateMembershipPolicy({ error: null }, formData);
  if (policy.error) return { error: policy.error };
  const gst = await updateGstSettings({ error: null }, formData);
  if (gst.error) return { error: `Membership policy saved, but GST wasn't: ${gst.error}` };
  return { error: null, ok: true };
}

export function MembershipTaxForm({
  gracePeriodDays,
  weekStart,
  gstEnabled,
  gstDefaultPercent,
}: {
  gracePeriodDays: number;
  weekStart: "Monday" | "Sunday";
  gstEnabled: boolean;
  gstDefaultPercent: number;
}) {
  const [state, formAction, pending] = useActionState(saveAll, { error: null } as State);
  const [grace, setGrace] = useState(String(gracePeriodDays));
  const [start, setStart] = useState<string>(weekStart);
  const [gst, setGst] = useState(gstEnabled);

  return (
    <form action={formAction} className="flex flex-col gap-7">
      <div className="flex flex-col gap-2.5">
        <span className="text-[15px] font-medium">Reminder grace after expiry</span>
        <SegmentedControl
          name="gracePeriodDays"
          aria-label="Reminder grace after expiry"
          options={GRACE_OPTIONS}
          value={grace}
          onChange={setGrace}
          disabled={pending}
        />
        <span className={fieldHint}>
          Groups overdue members for bulk reminders and expired-member emails. Expiry badges still
          follow the end date, and automatic WhatsApp expired notices use their own timing.
        </span>
      </div>

      <div className="flex flex-col gap-2.5">
        <span className="text-[15px] font-medium">Week starts on</span>
        <SegmentedControl
          name="weekStart"
          aria-label="Week starts on"
          options={WEEK_START_OPTIONS}
          value={start}
          onChange={setStart}
          disabled={pending}
        />
        <span className={fieldHint}>Used by weekly reports and the Payments “This week” filter.</span>
      </div>

      <div className="flex flex-col gap-4">
        <Toggle
          name="gstEnabled"
          density="comfortable"
          checked={gst}
          onChange={setGst}
          disabled={pending}
          label="Apply default GST rate"
          hint="For GST-enabled plans and products without their own rate. Switching this off does not remove GST from items with an explicit rate, and past payments keep their recorded tax."
        />
        {gst ? (
          <label className="flex max-w-xs flex-col gap-1.5">
            <span className={fieldLabel}>Default GST %</span>
            <input
              name="gstDefaultPercent"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              max="100"
              defaultValue={gstDefaultPercent}
              className={fieldInput()}
            />
          </label>
        ) : (
          <input type="hidden" name="gstDefaultPercent" value={gstDefaultPercent} />
        )}
      </div>

      {state.ok && !pending ? (
        <p role="status" className={okText}>
          Saved.
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className={errorBox}>
          {state.error}
        </p>
      ) : null}

      <button type="submit" disabled={pending} className={primaryButton}>
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save changes"}
        </ButtonLabel>
      </button>
    </form>
  );
}
