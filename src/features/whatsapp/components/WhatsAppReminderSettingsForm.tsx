"use client";

import { useActionState, useState } from "react";
import { updateWhatsAppReminderSettings, type UpdateWhatsAppReminderSettingsState } from "@/features/whatsapp/actions";
import { Toggle } from "@/components/Toggle";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";

const initialState: UpdateWhatsAppReminderSettingsState = { error: null };

/**
 * Two switches, deliberately nested rather than merged into one.
 *
 * `autoNotifications` is the master (migration 0069): it governs every
 * automated WhatsApp send this app makes on the gym's behalf — the expiry
 * ladder and the post-expiry notice (`ExpiredReminderToggle`, its own
 * separate switch, is also gated on this one being on). `enabled` is the
 * expiry-reminder sub-switch specifically.
 *
 * The automatic payment-receipt send this master switch originally also
 * covered (migration 0069) has since been permanently turned off by product
 * decision — a member never gets an unsolicited "payment successful"
 * WhatsApp text, only the email receipt (see receipt-delivery.ts) — so this
 * switch no longer affects payments at all, only membership reminders.
 *
 * The daily cron (/api/cron/whatsapp-reminders) requires both switches.
 * Neither switch is the actual gate on anything — every send re-resolves
 * the same state server-side (resolveAutoNotificationState) and credits are
 * enforced atomically in Postgres regardless.
 */
export function WhatsAppReminderSettingsForm({
  autoNotifications,
  enabled,
  days,
}: {
  autoNotifications: boolean;
  enabled: boolean;
  days: number;
}) {
  const [state, formAction, pending] = useActionState(updateWhatsAppReminderSettings, initialState);
  const [auto, setAuto] = useState(autoNotifications);
  const [on, setOn] = useState(enabled);

  return (
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Automatic WhatsApp
      </span>
      <p className="text-[11.5px] leading-relaxed text-mute">
        Let MyFitDesk message members on WhatsApp for you about their membership — reminders as it
        approaches expiry and a notice once it has expired. Each message costs credits.
      </p>

      <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
        <Toggle
          name="autoNotifications"
          checked={auto}
          onChange={setAuto}
          label="Send WhatsApp automatically"
        />
      </div>

      <div className="flex flex-col gap-3 border-[1.5px] border-line p-3">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Membership expiry reminders
        </span>
        <p className="text-[11.5px] leading-relaxed text-mute">
          Message a member each of the last few days before their membership expires — 3 days
          before, 2 days before, then the day before. Nothing is sent on or after the expiry date,
          and renewing stops the reminders immediately.
        </p>

        <div className="flex items-center justify-between gap-3">
          <Toggle
            name="enabled"
            checked={on}
            onChange={setOn}
            disabled={!auto}
            label="Send expiry reminders"
          />
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Start reminding this many days before expiry
          </span>
          <input
            type="number"
            name="days"
            min={1}
            max={60}
            defaultValue={days}
            disabled={!auto || !on}
            className="w-24 border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink disabled:opacity-50"
          />
          <span className="text-[10.5px] text-mute">
            One message per day from here down to the day before expiry.
          </span>
        </label>
      </div>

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
