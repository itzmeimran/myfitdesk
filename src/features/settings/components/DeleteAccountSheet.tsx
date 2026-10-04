"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { ButtonLabel } from "@/components/ButtonLabel";
import { DeleteIcon, CancelIcon, NextIcon, BackIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { requestAccountDeletion, type DeleteAccountState } from "@/features/settings/account-actions";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";

const initialState: DeleteAccountState = { error: null };

/**
 * Deactivation/deletion-request flow (requirement #13) — confirm → enter
 * current password → confirm again → mark deletion-requested. Never hard-
 * deletes anything itself; see account-actions.ts's own comment on why.
 */
export function DeleteAccountSheet({ isOwner }: { isOwner: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [state, formAction, pending] = useActionState(requestAccountDeletion, initialState);

  useEffect(() => {
    if (state.ok) {
      // Not /login — the session is deliberately left intact so this page
      // can offer a real "cancel this request" action (see account-
      // deactivated/actions.ts), not just a dead end.
      router.push("/account-deactivated");
    }
  }, [state.ok, router]);

  function close() {
    setOpen(false);
    setStep(1);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press-scale inline-flex min-h-[44px] w-full items-center justify-center gap-2 border-[1.5px] border-accent px-[18px] text-[14px] font-medium text-accent transition-colors hover:bg-accent hover:text-paper sm:w-auto"
      >
        <DeleteIcon size={ICON_SIZE.button} aria-hidden />
        {isOwner ? "Request deletion" : "Delete account"}
      </button>

      <Sheet open={open} onClose={close} eyebrow="Account" title="Delete account?">
        {step === 1 ? (
          <div className="flex flex-col gap-3">
            <p className="text-[12.5px] leading-relaxed text-mute">
              {isOwner
                ? "This deactivates your entire gym account for every staff member, effective immediately. Your data isn't erased right away — it's kept for review before final deletion."
                : "This deactivates your own login, effective immediately. Your gym's other data isn't affected."}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={close}
                className="flex flex-1 items-center justify-center gap-2 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
              >
                <CancelIcon size={ICON_SIZE.button} aria-hidden />
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="flex flex-[2] items-center justify-center gap-2 border-[1.5px] border-accent bg-transparent py-3 text-[12.5px] font-bold text-accent hover:bg-accent hover:text-paper"
              >
                <NextIcon size={ICON_SIZE.button} aria-hidden />
                Continue
              </button>
            </div>
          </div>
        ) : (
          <form action={formAction} className="flex flex-col gap-3">
            <p className="text-[12.5px] leading-relaxed text-mute">
              Enter your current password to confirm. You&apos;ll get a chance to cancel this
              request on the next screen if you change your mind.
            </p>
            <label className="flex flex-col gap-1.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                Current password
                <RequiredMark />
              </span>
              <PasswordField
                name="currentPassword"
                label="Current password"
                required
                autoComplete="current-password"
                className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
              />
            </label>

            {state.error ? (
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {state.error}
              </p>
            ) : null}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="flex flex-1 items-center justify-center gap-2 border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
              >
                <BackIcon size={ICON_SIZE.button} aria-hidden />
                Back
              </button>
              <button
                type="submit"
                disabled={pending}
                className="flex flex-[2] items-center justify-center bg-accent py-3 text-[12.5px] font-bold text-paper disabled:opacity-60"
              >
                <ButtonLabel icon={DeleteIcon} pending={pending}>
                  {pending ? "Deleting…" : "Confirm deletion"}
                </ButtonLabel>
              </button>
            </div>
          </form>
        )}
      </Sheet>
    </>
  );
}
