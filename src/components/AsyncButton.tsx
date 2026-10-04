"use client";

import { useCallback, useState } from "react";
import type { ButtonSize } from "@/core/ui/button-styles";
import { Button, type ButtonLook } from "./Button";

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
 * that aren't a plain form submit. Takes the same optional `icon` prop, so
 * an imperative action and a form-bound one look identical.
 *
 * Always `inline-flex items-center justify-center`, so the icon+label pair
 * stays centered inside the button regardless of how wide the button ends
 * up. Call sites should not repeat `flex`/`items-center`/`justify-center`
 * in their own `className`; just pass sizing/spacing/color classes. */
export function AsyncButton({
  onClick,
  pendingLabel,
  className,
  children,
  disabled,
  type = "button",
  size,
  fullWidth,
  ...look
}: ButtonLook & {
  onClick: () => Promise<void>;
  pendingLabel: string;
  /** Layout only once `variant` is set; the whole look until then. */
  className?: string;
  children: React.ReactNode;
  disabled?: boolean;
  type?: "button" | "submit";
  size?: ButtonSize;
  fullWidth?: boolean;
}) {
  const { run, pending } = useAsyncAction(onClick);
  return (
    <Button
      type={type}
      {...look}
      size={size}
      fullWidth={fullWidth}
      pending={pending}
      pendingLabel={pendingLabel}
      disabled={disabled}
      onClick={() => run()}
      className={className}
    >
      {children}
    </Button>
  );
}
