"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { changePassword, type ChangePasswordState } from "@/features/settings/account-actions";
import { useToast } from "@/components/Toast";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";
import { PasswordIcon } from "@/core/ui/icons";
import { errorBox, fieldInput, fieldLabel, primaryButton } from "./styles";

const initialState: ChangePasswordState = { error: null };

/** A disclosure row ("Change password  +") that opens the three-field form in
 * place, so a rarely used form doesn't dominate the Account section. */
export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState(changePassword, initialState);
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const toast = useToast();
  const panelId = useId();

  useEffect(() => {
    if (wasPending.current && !pending && state.ok) {
      formRef.current?.reset();
      setOpen(false);
      toast.success("Password updated.");
    }
    wasPending.current = pending;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, state.ok]);

  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[52px] items-center justify-between gap-3 text-left text-[15px]"
      >
        <span className="flex items-center gap-2.5">
          <PasswordIcon size={16} aria-hidden />
          Change password
        </span>
        <span aria-hidden className="text-[18px] leading-none text-mute">
          {open ? "−" : "+"}
        </span>
      </button>

      <div
        id={panelId}
        hidden={!open}
        className="fade-in"
      >
        <form ref={formRef} action={formAction} className="flex flex-col gap-3 pb-5">
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabel}>
              Current password
              <RequiredMark />
            </span>
            <PasswordField name="currentPassword" label="Current password" required autoComplete="current-password" className={fieldInput()} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabel}>
              New password
              <RequiredMark />
            </span>
            <PasswordField name="newPassword" label="New password" required minLength={8} autoComplete="new-password" className={fieldInput()} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabel}>
              Re-enter new password
              <RequiredMark />
            </span>
            <PasswordField name="confirmPassword" label="Re-enter new password" required minLength={8} autoComplete="new-password" className={fieldInput()} />
          </label>

          {state.error ? (
            <p role="alert" className={errorBox}>
              {state.error}
            </p>
          ) : null}

          <button type="submit" disabled={pending} className={primaryButton}>
            <ButtonLabel icon={PasswordIcon} pending={pending}>
              {pending ? "Updating…" : "Update password"}
            </ButtonLabel>
          </button>
        </form>
      </div>
    </div>
  );
}
