"use client";

import { useActionState, useEffect, useRef } from "react";
import { updateOwnerName, type UpdateOwnerNameState } from "@/features/settings/account-actions";
import { useToast } from "@/components/Toast";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { SaveIcon } from "@/core/ui/icons";
import { errorBox, fieldInput, fieldLabel, outlineButton } from "./styles";

const initialState: UpdateOwnerNameState = { error: null };

/** P4.7 — the owner's own name, editable from Settings. Sits in the
 * Account section rather than the gym-profile card: this is *who signs
 * in*, not a fact about the gym, the same distinction the email/role
 * fields right next to it already draw. */
export function OwnerNameForm({
  firstName,
  lastName,
}: {
  firstName: string | null;
  lastName: string | null;
}) {
  const [state, formAction, pending] = useActionState(updateOwnerName, initialState);
  const wasPending = useRef(false);
  const toast = useToast();

  useEffect(() => {
    if (wasPending.current && !pending && state.ok) {
      toast.success("Name updated.");
    }
    wasPending.current = pending;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, state.ok]);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-x-6 gap-y-4">
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={fieldLabel}>
            First name
            <RequiredMark />
          </span>
          <input name="firstName" defaultValue={firstName ?? ""} required className={fieldInput()} />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={fieldLabel}>Last name</span>
          <input name="lastName" defaultValue={lastName ?? ""} placeholder="Optional" className={fieldInput()} />
        </label>
      </div>

      {state.error ? (
        <p role="alert" className={errorBox}>
          {state.error}
        </p>
      ) : null}

      <button type="submit" disabled={pending} className={outlineButton}>
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save name"}
        </ButtonLabel>
      </button>
    </form>
  );
}
