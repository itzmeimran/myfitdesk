"use client";

import { useCallback, useState } from "react";

/**
 * Pending/disabled/prevent-double-submit for an *imperative* async call —
 * the counterpart to SubmitButton.tsx's useFormStatus, which only works for
 * a plain `<form action={...}>`. Use this for branch switch, CSV export,
 * WhatsApp/gateway connect, and anything else that calls a function
 * directly rather than binding to a form action.
 */
export function useAsyncAction<Args extends unknown[]>(
  action: (...args: Args) => Promise<void>,
): { run: (...args: Args) => void; pending: boolean } {
  const [pending, setPending] = useState(false);

  const run = useCallback(
    (...args: Args) => {
      if (pending) return; // prevent duplicate submissions
      setPending(true);
      void action(...args).finally(() => setPending(false));
    },
    [action, pending],
  );

  return { run, pending };
}

/** A button that runs an imperative async action and shows its own pending
 * state — same visual/behavioral contract as SubmitButton, for call sites
 * that aren't a plain form submit. */
export function AsyncButton({
  onClick,
  pendingLabel,
  className,
  children,
  disabled,
  type = "button",
}: {
  onClick: () => Promise<void>;
  pendingLabel: string;
  className: string;
  children: React.ReactNode;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const { run, pending } = useAsyncAction(onClick);
  return (
    <button
      type={type}
      disabled={disabled || pending}
      onClick={() => run()}
      className={`press-scale ${className} disabled:pointer-events-none disabled:opacity-60`}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
