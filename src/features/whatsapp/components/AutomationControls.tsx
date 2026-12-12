"use client";

import { Button } from "@/components/Button";
import { SaveIcon } from "@/core/ui/icons";
import { useRef, useState, useTransition } from "react";
import { Toggle } from "@/components/Toggle";
import { TimePicker } from "@/components/TimePicker";
import { useToast } from "@/components/Toast";
import {
  setWhatsAppAutomationPreference,
  type SetWhatsAppAutomationPreferenceInput,
} from "@/features/whatsapp/actions";
import { setOwnerAutomationPreference, type SetOwnerAutomationPreferenceInput } from "@/features/owner-notifications/actions";

/**
 * The instant-save controls behind the Automations tab. Nothing here has a
 * Save button: a switch flips at once, writes that single preference, and puts
 * itself back (with the reason) if the write is refused — the same shape as
 * the Overview money-mask toggle. Each control owns only its own value, so two
 * quick changes can never overwrite each other from a stale form snapshot.
 *
 * `disabled` is presentation only. Every rule (owner only, master switch first,
 * a sender must exist) is enforced again in the server action.
 */

type SaveResult = { error: string | null };

function useInstantBoolean(initial: boolean, save: (next: boolean) => Promise<SaveResult>) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function change(next: boolean) {
    setValue(next);
    setError(null);
    startTransition(async () => {
      let result: SaveResult;
      try {
        result = await save(next);
      } catch {
        result = { error: "Couldn't save this. Check your connection and try again." };
      }
      if (result.error) {
        setValue(!next);
        setError(result.error);
      }
    });
  }

  return { value, error, pending, change };
}

function SwitchRow({
  label,
  hint,
  initial,
  disabled,
  save,
}: {
  label: string;
  hint?: string;
  initial: boolean;
  disabled?: boolean;
  save: (next: boolean) => Promise<SaveResult>;
}) {
  const { value, error, pending, change } = useInstantBoolean(initial, save);
  return (
    <div className="flex flex-col gap-1.5" aria-busy={pending}>
      <Toggle checked={value} onChange={change} label={label} hint={hint} disabled={disabled || pending} />
      {error ? (
        <p role="alert" className="text-[11px] font-medium text-accent">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export type WhatsAppSwitchKey = Exclude<SetWhatsAppAutomationPreferenceInput["key"], "reminderDays">;

const AUTOMATION_TOAST_LABELS: Partial<Record<WhatsAppSwitchKey, string>> = {
  receipt: "Automatic payment receipts",
  invoice: "Automatic product invoices",
};

/** A member-facing automatic WhatsApp switch (master, receipt, reminders). */
export function WhatsAppAutomationSwitch({
  prefKey,
  initial,
  label,
  hint,
  disabled,
}: {
  prefKey: WhatsAppSwitchKey;
  initial: boolean;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  const toast = useToast();
  const toastLabel = AUTOMATION_TOAST_LABELS[prefKey];

  return (
    <SwitchRow
      label={label}
      hint={hint}
      initial={initial}
      disabled={disabled}
      save={async (next) => {
        const result = await setWhatsAppAutomationPreference({ key: prefKey, value: next });
        if (!result.error && toastLabel) {
          toast.success(`${toastLabel} turned ${next ? "on" : "off"}.`);
        }
        return result;
      }}
    />
  );
}

export type OwnerSwitchKey = Exclude<SetOwnerAutomationPreferenceInput["key"], "dailyBriefTime">;

/** A gym-owner-assistant switch (daily brief, inactivity, low credits). */
export function OwnerAutomationSwitch({
  prefKey,
  initial,
  label,
}: {
  prefKey: OwnerSwitchKey;
  initial: boolean;
  label: string;
}) {
  return (
    <SwitchRow
      label={label}
      initial={initial}
      save={(next) => setOwnerAutomationPreference({ key: prefKey, value: next })}
    />
  );
}

type FieldStatus = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

/**
 * A single value that saves when the person finishes with it (blur / Enter),
 * not on every keystroke — a half-typed "1" on the way to "14" must not be
 * written. Skips the write when nothing changed, and reverts to the last saved
 * value if the server refuses it.
 */
function useCommitOnBlur<T extends string | number>(
  initial: T,
  isValid: (raw: string) => boolean,
  parse: (raw: string) => T,
  save: (next: T) => Promise<SaveResult>,
  invalidMessage: string,
) {
  const [raw, setRaw] = useState(String(initial));
  const saved = useRef(String(initial));
  const [status, setStatus] = useState<FieldStatus>({ kind: "idle" });
  const [, startTransition] = useTransition();

  function commit() {
    if (raw === saved.current) return;
    if (!isValid(raw)) {
      setRaw(saved.current);
      setStatus({ kind: "error", message: invalidMessage });
      return;
    }
    setStatus({ kind: "saving" });
    startTransition(async () => {
      let result: SaveResult;
      try {
        result = await save(parse(raw));
      } catch {
        result = { error: "Couldn't save this. Check your connection and try again." };
      }
      if (result.error) {
        setRaw(saved.current);
        setStatus({ kind: "error", message: result.error });
      } else {
        saved.current = raw;
        setStatus({ kind: "saved" });
      }
    });
  }

  return { raw, setRaw, status, commit };
}

function StatusText({ status }: { status: FieldStatus }) {
  if (status.kind === "saving") return <span className="text-[10.5px] text-mute">Saving…</span>;
  if (status.kind === "saved") return <span className="text-[10.5px] font-medium text-positive">Saved</span>;
  if (status.kind === "error") {
    return (
      <span role="alert" className="text-[10.5px] font-medium text-accent">
        {status.message}
      </span>
    );
  }
  return null;
}

const FIELD_CLASS =
  "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink disabled:opacity-50";

/** "Start reminding this many days before expiry" — saves on blur / Enter. */
export function ReminderDaysField({ initial, disabled }: { initial: number; disabled?: boolean }) {
  const { raw, setRaw, status, commit } = useCommitOnBlur<number>(
    initial,
    (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 60,
    Number,
    (days) => setWhatsAppAutomationPreference({ key: "reminderDays", value: days }),
    "Enter a number of days between 1 and 60.",
  );
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
        Start reminding this many days before expiry
      </span>
      <span className="flex items-center gap-3">
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={60}
          value={raw}
          disabled={disabled}
          onChange={(e) => setRaw(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          aria-label="Days before expiry to start reminding"
          className={`w-24 ${FIELD_CLASS}`}
        />
        <StatusText status={status} />
      </span>
      <span className="text-[10.5px] text-mute">One message per day from here through the expiry day itself.</span>
    </label>
  );
}

/** The daily brief's delivery time — explicitly save the custom time control. */
export function DailyBriefTimeField({ initial }: { initial: string }) {
  const { raw, setRaw, status, commit } = useCommitOnBlur<string>(
    initial.slice(0, 5),
    (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
    String,
    (time) => setOwnerAutomationPreference({ key: "dailyBriefTime", value: time }),
    "Choose a valid delivery time in IST.",
  );
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Delivery time (IST)</span>
      <span className="flex flex-wrap items-center gap-3">
        <TimePicker value={raw} onChange={setRaw} required ariaLabel="Daily brief delivery time" />
        <Button variant="secondary" icon={SaveIcon} onClick={commit} pending={status.kind === "saving"}>
          Save time
        </Button>
        <StatusText status={status} />
      </span>
      <span className="text-[10.5px] text-mute">Uses IST. One brief per calendar date.</span>
    </label>
  );
}
