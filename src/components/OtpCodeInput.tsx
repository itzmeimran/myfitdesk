"use client";

import { forwardRef, useImperativeHandle, useRef } from "react";

/**
 * Six single-digit boxes for a one-time code. Typing moves forward,
 * Backspace on an empty box moves back, and pasting a whole code fills
 * every box. Controlled: `value` is the digits typed so far (up to
 * `length`), `onChange` receives the new string. Shared by WhatsApp login
 * and signup email verification.
 */
export type OtpCodeInputHandle = { focus: () => void };

export const OtpCodeInput = forwardRef<
  OtpCodeInputHandle,
  {
    value: string;
    onChange: (value: string) => void;
    /** Called once every box is filled. */
    onComplete?: (value: string) => void;
    length?: number;
    disabled?: boolean;
    invalid?: boolean;
    /** Submitted with the surrounding form when set. */
    name?: string;
  }
>(function OtpCodeInput({ value, onChange, onComplete, length = 6, disabled, invalid, name }, ref) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");

  useImperativeHandle(ref, () => ({
    focus: () => refs.current[Math.min(value.length, length - 1)]?.focus(),
  }));

  function commit(next: string[]) {
    if (disabled) return;
    const joined = next.join("").replace(/\D/g, "").slice(0, length);
    onChange(joined);
    if (joined.length === length) onComplete?.(joined);
  }

  function setDigit(index: number, raw: string) {
    const clean = raw.replace(/\D/g, "");
    if (clean.length > 1) {
      // Autofill or a paste landing in one box.
      fill(clean, index);
      return;
    }
    const next = [...digits];
    next[index] = clean;
    // Keep the code contiguous: clearing a middle box drops what follows.
    commit(clean ? next : next.slice(0, index));
    if (clean && index < length - 1) refs.current[index + 1]?.focus();
  }

  function fill(raw: string, from = 0) {
    const pasted = raw.replace(/\D/g, "").split("");
    if (!pasted.length) return;
    const next = [...digits.slice(0, from), ...pasted].slice(0, length);
    commit(next);
    refs.current[Math.min(next.length, length) - 1]?.focus();
  }

  return (
    <div
      className="grid gap-1.5"
      style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}
      onPaste={(event) => {
        event.preventDefault();
        if (disabled) return;
        fill(event.clipboardData.getData("text"));
      }}
    >
      {name ? <input type="hidden" name={name} value={value} /> : null}
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(element) => {
            refs.current[index] = element;
          }}
          aria-label={`Digit ${index + 1}`}
          aria-invalid={invalid || undefined}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          maxLength={index === 0 ? length : 1}
          value={digit}
          onChange={(event) => setDigit(index, event.target.value)}
          onFocus={(event) => event.target.select()}
          onKeyDown={(event) => {
            if (event.key === "Backspace" && !digits[index] && index > 0) refs.current[index - 1]?.focus();
            if (event.key === "ArrowLeft" && index > 0) refs.current[index - 1]?.focus();
            if (event.key === "ArrowRight" && index < length - 1) refs.current[index + 1]?.focus();
          }}
          disabled={disabled}
          className={`aspect-square min-w-0 border-[1.5px] bg-paper text-center text-lg font-bold text-ink focus-visible:border-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:opacity-60 ${
            invalid ? "border-accent" : "border-ink"
          }`}
        />
      ))}
    </div>
  );
});
