"use client";

import { useRef, useState } from "react";

/**
 * Six-box one-time-code field. One real (transparent) input sits over the
 * boxes, so paste, autofill (`one-time-code`), the mobile numeric keypad and
 * screen readers all work natively; the boxes only show what it holds.
 */
export function OtpCodeInput({
  name = "code",
  value,
  onChange,
  invalid = false,
  disabled = false,
  length = 6,
}: {
  name?: string;
  value: string;
  onChange: (next: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  length?: number;
}) {
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeIndex = Math.min(value.length, length - 1);

  return (
    <div className="relative w-full max-w-[400px]">
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }} aria-hidden>
        {Array.from({ length }, (_, i) => {
          const active = focused && i === activeIndex;
          return (
            <div
              key={i}
              className={`flex h-14 items-center justify-center border bg-white text-[22px] font-semibold transition-colors ${
                invalid ? "border-accent" : active || value[i] ? "border-ink" : "border-[#d9cfc3]"
              } ${active ? "shadow-[inset_0_0_0_1px_var(--ink)]" : ""}`}
            >
              {value[i] ?? ""}
            </div>
          );
        })}
      </div>
      <input
        ref={inputRef}
        name={name}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, length))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={length}
        aria-label="Verification code"
        aria-invalid={invalid}
        autoFocus
        className="absolute inset-0 h-full w-full cursor-text opacity-0"
      />
    </div>
  );
}
