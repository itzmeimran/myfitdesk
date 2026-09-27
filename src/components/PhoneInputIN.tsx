"use client";

import { useId, useState } from "react";

/** Strips a leading +91/91/0 country/trunk prefix and any non-digits, then
 * keeps the last 10 digits — used to seed the bare-digits display value
 * from an already-E.164-stored phone number (e.g. "+919900011008"). */
function extractDigits(raw: string): string {
  const digitsOnly = raw.replace(/\D/g, "");
  const stripped = digitsOnly.replace(/^91/, "").replace(/^0/, "");
  return stripped.slice(-10);
}

/**
 * The `+91 | 9876543210` split field used across every form that collects a
 * member's/staff's mobile number — a fixed, disabled "+91" box plus a
 * digits-only, max-10 input. Submits just the 10-digit value under `name`;
 * the server already normalizes via toE164(raw, "IN")
 * (src/core/phone/normalize.ts), which resolves a bare 10-digit Indian
 * number correctly on its own, so no "+91" needs to be prepended here.
 *
 * Controlled when both `value`/`onChange` are given (e.g. AddMemberForm,
 * which tracks phone in its own state); otherwise uncontrolled, seeding
 * from `defaultValue` (e.g. EditMemberForm's plain `<form action>` — same
 * pattern its other fields already use).
 */
/** A 10-digit Indian mobile number's first digit is always 6–9. Used only
 * for the inline "looks wrong" hint — the server's own `toE164()` is still
 * the real, authoritative check on submit. */
function looksInvalid(digits: string): boolean {
  return digits.length > 0 && (digits.length < 10 || !/^[6-9]/.test(digits));
}

export function PhoneInputIN({
  name,
  value,
  onChange,
  defaultValue,
  required,
  disabled,
  autoFocus,
  /** External (server-returned) error — always shown over the built-in
   * incomplete-number hint, and marks the field invalid even before the
   * person has touched it (e.g. re-rendering a form after a failed submit). */
  error,
  prefixClassName = "flex flex-shrink-0 items-center border-[1.5px] border-r-0 border-line bg-sand px-3 text-[13px] font-bold text-mute2",
  inputClassName = "min-w-0 flex-1 border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] text-ink outline-none focus:border-ink",
}: {
  name: string;
  value?: string;
  onChange?: (digits: string) => void;
  defaultValue?: string;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  error?: string | null;
  /** Override to match the host page's own input styling (e.g. the
   * signup page's border-ink/py-3 look vs. the dashboard's border-line). */
  prefixClassName?: string;
  inputClassName?: string;
}) {
  const isControlled = value !== undefined && onChange !== undefined;
  const [internal, setInternal] = useState(() => extractDigits(defaultValue ?? ""));
  const [touched, setTouched] = useState(false);
  const digits = isControlled ? value : internal;
  const errorId = useId();

  function handleChange(raw: string) {
    const cleaned = raw.replace(/\D/g, "").slice(0, 10);
    if (isControlled) {
      onChange!(cleaned);
    } else {
      setInternal(cleaned);
    }
  }

  const showIncompleteHint = touched && !error && looksInvalid(digits);
  const invalid = Boolean(error) || showIncompleteHint;
  const message = error ?? (showIncompleteHint ? "Enter a valid 10-digit mobile number." : null);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex">
        <span
          className={`${prefixClassName} ${invalid ? "border-accent" : ""} ${disabled ? "opacity-60" : ""}`}
        >
          +91
        </span>
        <input
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          name={name}
          value={digits}
          onChange={(e) => handleChange(e.target.value)}
          onBlur={() => setTouched(true)}
          onKeyDown={(e) => {
            // Reject non-numeric keystrokes outright rather than only
            // filtering on change, so a paste-then-type flow can't briefly
            // show invalid characters.
            if (e.key.length === 1 && !/[0-9]/.test(e.key) && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
            }
          }}
          required={required}
          disabled={disabled}
          autoFocus={autoFocus}
          maxLength={10}
          placeholder="10 digits"
          aria-invalid={invalid || undefined}
          aria-describedby={message ? errorId : undefined}
          className={`${inputClassName} ${invalid ? "border-accent focus:border-accent" : ""} ${
            disabled ? "cursor-not-allowed opacity-60" : ""
          }`}
        />
      </div>
      {message ? (
        <p id={errorId} className="text-[10.5px] font-medium text-accent">
          {message}
        </p>
      ) : null}
    </div>
  );
}
