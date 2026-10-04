"use client";

import { Button } from "@/components/Button";
import { useActionState } from "react";
import { resetPassword, type ResetPasswordState } from "@/features/auth/actions";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";
import { PasswordIcon } from "@/core/ui/icons";

const initialState: ResetPasswordState = { error: null };

export function ResetPasswordForm() {
  const [state, formAction, pending] = useActionState(resetPassword, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-4 p-6">
      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          New password
          <RequiredMark />
        </span>
        <PasswordField
          name="password"
          label="New password"
          autoComplete="new-password"
          placeholder="••••••••"
          minLength={8}
          required
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Confirm password
          <RequiredMark />
        </span>
        <PasswordField
          name="confirmPassword"
          label="Confirm password"
          autoComplete="new-password"
          placeholder="••••••••"
          minLength={8}
          required
        />
      </label>

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" variant="primary" fullWidth icon={PasswordIcon} pending={pending} pendingLabel="Saving…">Set new password</Button>
    </form>
  );
}
