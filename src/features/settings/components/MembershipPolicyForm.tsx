"use client";

import { useActionState, useState } from "react";
import {
  updateMembershipPolicy,
  type UpdateMembershipPolicyState,
} from "@/features/settings/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";

const initialState: UpdateMembershipPolicyState = { error: null };
const GRACE_OPTIONS = [0, 3, 7];
const WEEK_START_OPTIONS = ["Monday", "Sunday"] as const;

function segButton(active: boolean) {
  return `flex-1 min-h-[42px] border-[1.5px] font-body text-[11.5px] font-bold cursor-pointer ${
    active ? "border-ink bg-ink text-paper" : "border-line bg-transparent text-ink"
  }`;
}

export function MembershipPolicyForm({
  gracePeriodDays,
  weekStart,
}: {
  gracePeriodDays: number;
  weekStart: "Monday" | "Sunday";
}) {
  const [state, formAction, pending] = useActionState(updateMembershipPolicy, initialState);
  const [grace, setGrace] = useState(gracePeriodDays);
  const [start, setStart] = useState<"Monday" | "Sunday">(weekStart);

  return (
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Membership &amp; reporting
      </span>
      <p className="text-[11.5px] leading-relaxed text-mute">
        Reminder grace days affect how overdue members are grouped for bulk reminders and when expired-member emails are sent. Membership validity and expiry badges stay based on the membership end date. Automatic WhatsApp expired notices use their own timing.
      </p>

      <input type="hidden" name="gracePeriodDays" value={grace} />
      <input type="hidden" name="weekStart" value={start} />

      <span className="text-[12px] font-bold">Reminder grace days after expiry</span>
      <div className="flex gap-2">
        {GRACE_OPTIONS.map((g) => (
          <button key={g} type="button" onClick={() => setGrace(g)} className={segButton(grace === g)}>
            {g === 0 ? "None" : `${g} days`}
          </button>
        ))}
      </div>

      <span className="mt-0.5 text-[11.5px] leading-relaxed text-mute">Week starts on</span>
      <p className="text-[12px] leading-relaxed text-mute">Used by weekly reports and the Payments “This week” filter.</p>
      <div className="flex gap-2">
        {WEEK_START_OPTIONS.map((w) => (
          <button key={w} type="button" onClick={() => setStart(w)} className={segButton(start === w)}>
            {w}
          </button>
        ))}
      </div>

      {state.ok && !pending ? <p role="status" className="text-[12px] font-bold text-positive">Policy saved.</p> : null}
      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center mt-0.5 border-[1.5px] border-ink bg-ink py-2.5 text-[12px] font-bold uppercase tracking-[0.12em] text-hi disabled:opacity-60"
      >
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save policy"}
        </ButtonLabel>
      </button>
    </form>
  );
}
