"use client";

import { useFormStatus } from "react-dom";
import type { IconType } from "@/core/ui/icons";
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
 */
export function SubmitButton({
  children,
  pendingLabel,
  className,
  icon,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  className: string;
  icon?: IconType;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={`press-scale ${className} disabled:pointer-events-none disabled:opacity-60`}
    >
      <ButtonLabel icon={icon} pending={pending}>
        {pending ? pendingLabel : children}
      </ButtonLabel>
    </button>
  );
}
