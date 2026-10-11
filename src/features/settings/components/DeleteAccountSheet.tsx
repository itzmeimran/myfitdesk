"use client";

import { Button } from "@/components/Button";
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { DeleteIcon, CancelIcon, NextIcon, BackIcon } from "@/core/ui/icons";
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
      <Button variant="danger" fullWidth icon={DeleteIcon} onClick={() => setOpen(true)} className="sm:w-auto sm:self-start">
        {isOwner ? "Request deletion" : "Delete account"}
      </Button>

      <Sheet open={open} onClose={close} eyebrow={isOwner ? "Gym" : "Account"} title={isOwner ? "Delete gym?" : "Delete account?"}>
        {step === 1 ? (
          <div className="flex flex-col gap-3">
            <p className="text-[12.5px] leading-relaxed text-mute">
              {isOwner
                ? "This isolates your entire gym immediately. You have 7 days to restore it. After that, the gym's records and uploads are permanently deleted automatically."
                : "This deactivates your own login, effective immediately. Your gym's other data isn't affected."}
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" icon={CancelIcon} onClick={close} className="flex-1">
                Cancel
              </Button>
              <Button variant="danger" icon={NextIcon} onClick={() => setStep(2)} className="flex-[2]">
                Continue
              </Button>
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
              <Button variant="secondary" icon={BackIcon} onClick={() => setStep(1)} className="flex-1">
                Back
              </Button>
              <Button type="submit" variant="danger" icon={DeleteIcon} pending={pending} pendingLabel={isOwner ? "Scheduling deletion…" : "Deactivating…"} className="flex-[2]">
                Confirm deletion
              </Button>
            </div>
          </form>
        )}
      </Sheet>
    </>
  );
}
