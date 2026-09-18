"use client";

import { useState } from "react";
import { ShowIcon, HideIcon } from "@/core/ui/icons";

type PasswordFieldProps = Omit<React.ComponentPropsWithoutRef<"input">, "type" | "className"> & {
  /** Used only for the toggle button's aria-label ("Show/Hide {label}"). Not
   * rendered as a visible label — every call site keeps its own `<label>`
   * markup (which varies: RequiredMark, inline links, mismatch styling), so
   * this component only ever replaces the bare `<input type="password">`. */
  label?: string;
  /** Class for the input itself. `pr-11` is always appended so the toggle
   * button never overlaps typed text, regardless of what a call site passes. */
  className?: string;
  /** Class for the relatively-positioned wrapper around the input + toggle. */
  wrapperClassName?: string;
  /** Class for the toggle button. */
  toggleClassName?: string;
  iconSize?: number;
};

/**
 * A password `<input>` with a Lucide eye/eye-off toggle to reveal what was
 * typed — the one implementation every password field in the app shares, so
 * a future change to this behavior (icon, sizing, a11y) is one edit instead
 * of a rework across every form. Renders only the input + toggle; the
 * surrounding `<label>`, required-mark and error text stay with the caller.
 */
export function PasswordField({
  label = "password",
  className = "w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none",
  wrapperClassName = "relative flex items-center",
  toggleClassName = "absolute right-2.5 flex h-7 w-7 items-center justify-center text-mute",
  iconSize = 16,
  ...inputProps
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const lowerLabel = label.toLowerCase();

  return (
    <div className={wrapperClassName}>
      <input {...inputProps} type={visible ? "text" : "password"} className={`${className} pr-11`} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? `Hide ${lowerLabel}` : `Show ${lowerLabel}`}
        className={toggleClassName}
      >
        {visible ? <HideIcon size={iconSize} aria-hidden /> : <ShowIcon size={iconSize} aria-hidden />}
      </button>
    </div>
  );
}
