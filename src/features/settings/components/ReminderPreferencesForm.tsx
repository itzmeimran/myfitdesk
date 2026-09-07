"use client";

import { useActionState, useState } from "react";
import {
  updateReminderPreferences,
  type UpdateReminderPreferencesState,
} from "@/features/settings/actions";
import { Toggle } from "@/components/Toggle";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";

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
  /** Channel picker and the payment-due toggle are hidden — see the
   * comments below. Kept in the prop signature so the caller (and the DB
   * row/columns it reads) doesn't need to change; just unused here. */
  defaultChannel?: "WhatsApp" | "SMS";
}) {
  const [state, formAction, pending] = useActionState(updateReminderPreferences, initialState);
  const [renewal, setRenewal] = useState(renewalRemindersEnabled);
  const [weeklyDigest, setWeeklyDigest] = useState(weeklyDigestEnabled);

  return (
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      {/* Both hidden controls (see the comments at each one) are still
          required fields on updateReminderPreferences — carry the existing
          values through unchanged rather than silently clearing them. */}
      <input type="hidden" name="defaultChannel" value={defaultChannel ?? "WhatsApp"} />
      {paymentRemindersEnabled ? <input type="hidden" name="paymentRemindersEnabled" value="on" /> : null}
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Reminders
      </span>
      <p className="text-[11.5px] leading-relaxed text-mute">
        Renewal reminders email the member directly when their membership is about to expire, and
        again if it lapses — checked once a day. The weekly digest emails you a summary of the last
        seven days. Both need an email address on file.
      </p>

      <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
        <Toggle
          name="renewalRemindersEnabled"
          checked={renewal}
          onChange={setRenewal}
          label="Membership renewal reminders"
        />
      </div>

      {/*
        Payment due reminders are hidden rather than shown as a control that
        does nothing (audit finding M-10). There is no due date or
        instalment anywhere in this schema to trigger one from — a payment
        is either recorded or it isn't — so wiring this would mean inventing
        the trigger point, which is exactly the half-implemented capability
        this project's rules forbid. The column and the round-trip stay, so
        nothing is lost when a due-date concept exists; put the toggle back
        then.
      */}

      <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
        <Toggle
          name="weeklyDigestEnabled"
          checked={weeklyDigest}
          onChange={setWeeklyDigest}
          label="Weekly owner digest"
        />
      </div>

      {/*
        Default Reminder Channel (WhatsApp/SMS) is temporarily hidden — SMS
        has no approved DLT template configured yet and WhatsApp Business
        messaging isn't connected for most gyms yet (see WhatsAppSettingsCard,
        also hidden). Reminders still work via in-app + email above; this
        picker chose between two channels neither of which can actually send
        right now. Not deleted — the `defaultChannel` prop, the DB column,
        and updateReminderPreferences all still round-trip it unchanged, so
        re-enabling this is just uncommenting the block below once a channel
        actually sends.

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
      */}

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center press-scale bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save reminder settings"}
        </ButtonLabel>
      </button>
    </form>
  );
}
