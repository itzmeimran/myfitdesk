"use client";

import { useActionState, useState } from "react";
import { Toggle } from "@/components/Toggle";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";
import {
  updateOwnerAutomationSettings,
  type OwnerAutomationSettingsState,
} from "../actions";

const initialState: OwnerAutomationSettingsState = { error: null };

export function OwnerAutomationSettingsForm({
  dailyBriefEnabled,
  dailyBriefTime,
  inactivityAlertsEnabled,
  lowCreditAlertsEnabled,
}: {
  dailyBriefEnabled: boolean;
  dailyBriefTime: string;
  inactivityAlertsEnabled: boolean;
  lowCreditAlertsEnabled: boolean;
}) {
  const [state, action, pending] = useActionState(updateOwnerAutomationSettings, initialState);
  const [daily, setDaily] = useState(dailyBriefEnabled);
  const [inactive, setInactive] = useState(inactivityAlertsEnabled);
  const [credits, setCredits] = useState(lowCreditAlertsEnabled);

  return (
    <form action={action} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Gym Owner Assistant</span>
      <p className="text-[11.5px] leading-relaxed text-mute">
        Operational updates sent to the primary owner from MyFitDesk&apos;s managed WhatsApp number. These do not use member-message credits.
      </p>

      <div className="flex flex-col gap-3 border-[1.5px] border-line p-3">
        <Toggle name="dailyBriefEnabled" checked={daily} onChange={setDaily} label="Daily gym brief" />
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Delivery time</span>
          <input
            type="time"
            name="dailyBriefTime"
            min="04:00"
            max="12:00"
            defaultValue={dailyBriefTime.slice(0, 5)}
            aria-disabled={!daily}
            className="w-36 border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
          <span className="text-[10.5px] text-mute">Uses your gym timezone. One brief per local calendar date.</span>
        </label>
      </div>

      <div className="flex items-center justify-between gap-3 border-[1.5px] border-line p-3">
        <Toggle name="inactivityAlertsEnabled" checked={inactive} onChange={setInactive} label="Owner inactivity alerts" />
      </div>
      <div className="flex items-center justify-between gap-3 border-[1.5px] border-line p-3">
        <Toggle name="lowCreditAlertsEnabled" checked={credits} onChange={setCredits} label="Low WhatsApp credit alerts" />
      </div>

      {state.error ? <p className="text-[12px] font-medium text-accent">{state.error}</p> : null}
      {state.saved && !state.error ? <p className="text-[12px] font-medium text-positive">Owner automations saved.</p> : null}

      <button
        type="submit"
        disabled={pending}
        className="press-scale flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi disabled:opacity-60"
      >
        <ButtonLabel icon={SaveIcon} pending={pending}>{pending ? "Saving…" : "Save owner automations"}</ButtonLabel>
      </button>
    </form>
  );
}
