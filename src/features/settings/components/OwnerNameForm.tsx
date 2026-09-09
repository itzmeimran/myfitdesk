"use client";

import { useActionState, useEffect, useRef } from "react";
import { updateOwnerName, type UpdateOwnerNameState } from "@/features/settings/account-actions";
import { useToast } from "@/components/Toast";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { SaveIcon } from "@/core/ui/icons";

const initialState: UpdateOwnerNameState = { error: null };

/** P4.7 — the owner's own name, editable from Settings. Sits in the
 * Account section rather than the gym-profile card: this is *who signs
 * in*, not a fact about the gym, the same distinction the email/role
 * fields right below it already draw. */
export function OwnerNameForm({
  firstName,
  lastName,
}: {
  firstName: string | null;
  lastName: string | null;
}) {
  const [state, formAction, pending] = useActionState(updateOwnerName, initialState);
  const formRef = useRef<HTMLFormElement>(null);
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
    <form ref={formRef} action={formAction} className="flex flex-col gap-2.5">
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            First name
            <RequiredMark />
          </span>
          <input
            name="firstName"
            key={`firstName:${state.values?.firstName ?? firstName ?? ""}`}
            defaultValue={state.values?.firstName ?? firstName ?? ""}
            required
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Last name</span>
          <input
            name="lastName"
            key={`lastName:${state.values?.lastName ?? lastName ?? ""}`}
            defaultValue={state.values?.lastName ?? lastName ?? ""}
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
        </label>
      </div>

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="press-scale flex items-center justify-center border-[1.5px] border-ink py-2.5 text-[12px] font-bold text-ink transition hover:bg-ink hover:text-sand disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save name"}
        </ButtonLabel>
      </button>
    </form>
  );
}
