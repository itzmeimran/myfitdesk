"use client";

import { useActionState } from "react";
import {
  updateReminderPreferences,
  type UpdateReminderPreferencesState,
} from "@/features/settings/actions";

const initialState: UpdateReminderPreferencesState = { error: null };

export function ReminderPreferencesForm({
  renewalRemindersEnabled,
  paymentRemindersEnabled,
  weeklyDigestEnabled,
  defaultChannel,
}: {
  renewalRemindersEnabled: boolean;
  paymentRemindersEnabled: boolean;
  weeklyDigestEnabled: boolean;
  defaultChannel: "WhatsApp" | "SMS";
}) {
  const [state, formAction, pending] = useActionState(updateReminderPreferences, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Reminders
      </span>
      <p className="text-[11.5px] leading-relaxed text-mute">
        These just save your preference for now — nothing sends yet, there&apos;s no reminder
        system built.
      </p>

      <label className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
        <span className="text-[12.5px] font-bold">Membership renewal reminders</span>
        <input
          type="checkbox"
          name="renewalRemindersEnabled"
          defaultChecked={renewalRemindersEnabled}
          className="h-4 w-4"
        />
      </label>

      <label className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
        <span className="text-[12.5px] font-bold">Payment due reminders</span>
        <input
          type="checkbox"
          name="paymentRemindersEnabled"
          defaultChecked={paymentRemindersEnabled}
          className="h-4 w-4"
        />
      </label>

      <label className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
        <span className="text-[12.5px] font-bold">Weekly owner digest</span>
        <input
          type="checkbox"
          name="weeklyDigestEnabled"
          defaultChecked={weeklyDigestEnabled}
          className="h-4 w-4"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Default reminder channel
        </span>
        <select
          name="defaultChannel"
          defaultValue={defaultChannel}
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        >
          <option value="WhatsApp">WhatsApp</option>
          <option value="SMS">SMS</option>
        </select>
      </label>

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        {pending ? "Saving…" : "Save reminder settings"}
      </button>
    </form>
  );
}
