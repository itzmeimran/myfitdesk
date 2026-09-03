"use client";

import { useFormStatus } from "react-dom";

/**
 * A submit button that shows its own pending state via `useFormStatus`,
 * for the plain `<form action={someServerAction}>` pattern (no
 * `useActionState`, so the parent stays a Server Component) — e.g. sign
 * out, archive, confirm/reject payment, revoke invitation. Must render as a
 * descendant of the `<form>` it belongs to.
 */
export function SubmitButton({
  children,
  pendingLabel,
  className,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  className: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={`press-scale ${className} disabled:pointer-events-none disabled:opacity-60`}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
