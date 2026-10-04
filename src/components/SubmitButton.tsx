"use client";

import { useFormStatus } from "react-dom";
import type { ButtonSize } from "@/core/ui/button-styles";
import { Button, type ButtonLook } from "./Button";

/**
 * A submit button that shows its own pending state via `useFormStatus`,
 * for the plain `<form action={someServerAction}>` pattern (no
 * `useActionState`, so the parent stays a Server Component) — e.g. sign
 * out, archive, confirm/reject payment, revoke invitation. Must render as a
 * descendant of the `<form>` it belongs to.
 *
 * It is `Button` plus `useFormStatus`: pass `variant`/`size` for the app's
 * standard look. Call sites that haven't been migrated yet still pass their
 * own `className` and no `variant`, and get the structural base only.
 *
 * Pass `icon` (a semantic alias from `@/core/ui/icons`) to get the app's
 * standard "[icon] Label" treatment; the icon slot is swapped for a spinner
 * while pending, so the button keeps its icon column and doesn't reflow.
 */
export function SubmitButton({
  children,
  pendingLabel,
  className,
  ariaLabel,
  pressed,
  size,
  fullWidth,
  ...look
}: ButtonLook & {
  children: React.ReactNode;
  pendingLabel: string;
  /** Layout only once `variant` is set; the whole look until then. */
  className?: string;
  /** For an icon-only button, whose visible children are a glyph. */
  ariaLabel?: string;
  /** For one of a set of choices, where exactly one is selected. */
  pressed?: boolean;
  size?: ButtonSize;
  fullWidth?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      {...look}
      size={size}
      fullWidth={fullWidth}
      pending={pending}
      pendingLabel={pendingLabel}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      className={className}
    >
      {children}
    </Button>
  );
}
