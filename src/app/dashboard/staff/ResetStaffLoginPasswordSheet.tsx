"use client";

import { useActionState, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { CopyRow } from "@/components/CopyRow";
import { ConfirmIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { resetStaffLoginPassword, type ResetStaffLoginPasswordState } from "./actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { PasswordIcon } from "@/core/ui/icons";

const initialState: ResetStaffLoginPasswordState = { error: null, reset: null };

/** Owner-side "reset this username login's password" — only shown for
 * accounts created via CreateStaffLoginForm (no real email on file), since
 * a real-email account already has its own self-service /forgot-password
 * flow. See resetStaffLoginPassword's own comment in actions.ts. */
export function ResetStaffLoginPasswordSheet({ membershipId, name }: { membershipId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(resetStaffLoginPassword, initialState);

  function close() {
    setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Reset password"
        className="flex flex-shrink-0 items-center justify-center gap-2 border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-ink hover:text-ink active:scale-[0.97]"
      >
        <PasswordIcon size={ICON_SIZE.button} aria-hidden />
        <span className="sm:hidden">Password</span>
        <span className="hidden sm:inline">Reset password</span>
      </button>

      <Sheet open={open} onClose={close} eyebrow={name} title="Reset password">
        {state.reset ? (
          <div className="flex flex-col gap-3">
            <p className="text-[12px] leading-relaxed text-mute">
              Share this new password with {name} however&apos;s easiest.{" "}
              <strong className="text-ink">It won&apos;t be shown again.</strong>
            </p>
            <CopyRow label="Username" value={state.reset.username} />
            <CopyRow label="New temporary password" value={state.reset.password} />
            <p className="text-[11px] leading-relaxed text-mute">
              They&apos;ll be asked to set their own password the next time they sign in.
            </p>
            <button
              type="button"
              onClick={close}
              className="flex items-center justify-center gap-2 border-[1.5px] border-line py-2.5 text-[11px] font-bold uppercase tracking-[0.1em] transition hover:border-ink active:scale-[0.97]"
            >
              <ConfirmIcon size={ICON_SIZE.button} aria-hidden />
              Done
            </button>
          </div>
        ) : (
          <form action={formAction} className="flex flex-col gap-3">
            <input type="hidden" name="membershipId" value={membershipId} />
            <p className="text-[12.5px] leading-relaxed text-mute">
              This generates a new temporary password for {name} and invalidates their current
              one — do this only if they&apos;ve actually lost access.
            </p>

            {state.error ? (
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {state.error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={pending}
              className="flex items-center justify-center bg-accent py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-paper transition active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={PasswordIcon} pending={pending}>
                {pending ? "Resetting…" : "Reset password"}
              </ButtonLabel>
            </button>
          </form>
        )}
      </Sheet>
    </>
  );
}
