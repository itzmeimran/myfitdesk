"use client";

import { useActionState } from "react";
import { resetPassword, type ResetPasswordState } from "@/features/auth/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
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
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          placeholder="••••••••"
          minLength={8}
          required
          className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Confirm password
          <RequiredMark />
        </span>
        <input
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          placeholder="••••••••"
          minLength={8}
          required
          className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
        />
      </label>

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center mt-1 w-full bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={PasswordIcon} pending={pending}>
          {pending ? "Saving…" : "Set new password"}
        </ButtonLabel>
      </button>
    </form>
  );
}
