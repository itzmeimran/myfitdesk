"use client";

import { useFormStatus } from "react-dom";
import type { IconType } from "@/core/ui/icons";
import { FOCUS_RING } from "@/core/ui/button-styles";
import { ButtonLabel } from "./ButtonLabel";

/**
 * A submit button that shows its own pending state via `useFormStatus`,
 * for the plain `<form action={someServerAction}>` pattern (no
 * `useActionState`, so the parent stays a Server Component) — e.g. sign
 * out, archive, confirm/reject payment, revoke invitation. Must render as a
 * descendant of the `<form>` it belongs to.
 *
 * Pass `icon` (a semantic alias from `@/core/ui/icons`) to get the app's
 * standard "[icon] Label" treatment; the icon slot is swapped for a spinner
 * while pending, so the button keeps its icon column and doesn't reflow.
 *
 * Always `inline-flex items-center justify-center`, so the icon+label pair
 * stays centered inside the button regardless of how wide the button ends
 * up (a `w-full`/`flex-1` call site, a stretched grid cell, …) — this
 * doesn't rely on a browser's default `<button>` text-align. Call sites
 * should not repeat `flex`/`items-center`/`justify-center` in their own
 * `className`; just pass sizing/spacing/color classes.
 */
export function SubmitButton({
  children,
  pendingLabel,
  className,
  icon,
  ariaLabel,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  className: string;
  icon?: IconType;
  /** For an icon-only button, whose visible children are a glyph. */
  ariaLabel?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-label={ariaLabel}
      className={`press-scale inline-flex items-center justify-center ${className} disabled:pointer-events-none disabled:opacity-60 ${FOCUS_RING}`}
    >
      <ButtonLabel icon={icon} pending={pending}>
        {pending ? pendingLabel : children}
      </ButtonLabel>
    </button>
  );
}
