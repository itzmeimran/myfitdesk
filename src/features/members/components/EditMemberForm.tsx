"use client";

import { useActionState, useEffect, useRef } from "react";
import { updateMember, type UpdateMemberState } from "@/features/members/actions";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { SaveIcon } from "@/core/ui/icons";

const initialState: UpdateMemberState = { error: null };

export function EditMemberForm({
  memberId,
  firstName,
  lastName,
  phone,
  email,
  onSuccess,
}: {
  memberId: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(updateMember, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="memberId" value={memberId} />

      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          First name
          <RequiredMark />
        </span>
        <input
          name="firstName"
          // `key` is load-bearing: React resets an uncontrolled field once a
          // form Action completes, so re-keying on the echoed value is what
          // puts the user's own text back after a rejected save.
          key={`firstName:${state.values?.firstName ?? firstName}`}
          defaultValue={state.values?.firstName ?? firstName}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Last name <span className="font-normal normal-case tracking-normal text-mute">— optional</span>
        </span>
        <input
          name="lastName"
          key={`lastName:${state.values?.lastName ?? lastName ?? ""}`}
          defaultValue={state.values?.lastName ?? lastName ?? ""}
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Mobile number
          <RequiredMark />
        </span>
        <PhoneInputIN name="phone" defaultValue={phone ?? ""} required />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Email <span className="font-normal normal-case tracking-normal text-mute">— optional</span>
        </span>
        <input
          name="email"
          key={`email:${state.values?.email ?? email ?? ""}`}
          defaultValue={state.values?.email ?? email ?? ""}
          placeholder="for receipts"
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
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save changes"}
        </ButtonLabel>
      </button>
    </form>
  );
}
