"use client";

import { useActionState, useState } from "react";
import { updateWhatsAppReminderSettings, type UpdateWhatsAppReminderSettingsState } from "@/features/whatsapp/actions";
import { Toggle } from "@/components/Toggle";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";

const initialState: UpdateWhatsAppReminderSettingsState = { error: null };

/**
 * Spec section 6 — a per-org "WhatsApp Expiry Reminder [ON/OFF], send N
 * days before expiry" control, backed by
 * whatsapp_integrations.expiry_reminder_enabled/expiry_reminder_days. The
 * daily cron (/api/cron/whatsapp-reminders) reads exactly this row.
 */
export function WhatsAppReminderSettingsForm({ enabled, days }: { enabled: boolean; days: number }) {
  const [state, formAction, pending] = useActionState(updateWhatsAppReminderSettings, initialState);
  const [on, setOn] = useState(enabled);

  return (
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        WhatsApp expiry reminder
      </span>
      <p className="text-[11.5px] leading-relaxed text-mute">
        Automatically message a member on WhatsApp a set number of days before their membership
        expires. Checked once a day; a member is never reminded twice for the same expiry date.
      </p>

      <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
        <Toggle name="enabled" checked={on} onChange={setOn} label="Send WhatsApp expiry reminders" />
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Send reminder this many days before expiry
        </span>
        <input
          type="number"
          name="days"
          min={1}
          max={60}
          defaultValue={days}
          disabled={!on}
          className="w-24 border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink disabled:opacity-50"
        />
      </label>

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
