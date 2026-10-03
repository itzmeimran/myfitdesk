"use client";

import { useActionState, useEffect, useRef } from "react";
import { changePassword, type ChangePasswordState } from "@/features/settings/account-actions";
import { useToast } from "@/components/Toast";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";
import { PasswordIcon } from "@/core/ui/icons";

const initialState: ChangePasswordState = { error: null };

export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState(changePassword, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const toast = useToast();

  useEffect(() => {
    if (wasPending.current && !pending && state.ok) {
      formRef.current?.reset();
      toast.success("Password updated.");
    }
    wasPending.current = pending;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, state.ok]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Change password</span>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12px] font-bold text-mute">Current password<RequiredMark /></span>
        <PasswordField name="currentPassword" label="Current password" required autoComplete="current-password"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink" />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          New password
          <RequiredMark />
        </span>
        <PasswordField
          name="newPassword"
          label="New password"
          required
          minLength={8}
          autoComplete="new-password"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Re-enter new password
          <RequiredMark />
        </span>
        <PasswordField
          name="confirmPassword"
          label="Re-enter new password"
          required
          minLength={8}
          autoComplete="new-password"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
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
        className="flex items-center justify-center press-scale bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={PasswordIcon} pending={pending}>
          {pending ? "Updating…" : "Update password"}
        </ButtonLabel>
      </button>
    </form>
  );
}
