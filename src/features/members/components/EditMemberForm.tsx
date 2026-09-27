"use client";

import { useActionState, useEffect, useRef, useState } from "react";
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
  gender = null,
  whatsappOptOut = false,
  onSuccess,
}: {
  memberId: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  gender?: "male" | "female" | null;
  whatsappOptOut?: boolean;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(updateMember, initialState);
  const wasPending = useRef(false);
  const [genderValue, setGenderValue] = useState(gender);
  const [optOut, setOptOut] = useState(whatsappOptOut);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      {/* TEMPORARY DEBUG — remove once the empty-fields report is diagnosed.
          Shows exactly what this component received as props, so a
          screenshot tells us whether the data is wrong or the rendering is. */}
      <pre className="whitespace-pre-wrap break-all border-2 border-dashed border-accent bg-accent/10 p-2 text-[10px] text-accent">
        DEBUG props: {JSON.stringify({ memberId, firstName, lastName, phone, email, gender })}
      </pre>
      <input type="hidden" name="memberId" value={memberId} />

      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          First name
          <RequiredMark />
        </span>
        <input
          name="firstName"
          defaultValue={firstName}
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
          defaultValue={lastName ?? ""}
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
          defaultValue={email ?? ""}
          placeholder="for receipts"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Gender <span className="font-normal normal-case tracking-normal text-mute">— optional</span>
        </span>
        <input type="hidden" name="gender" value={genderValue ?? ""} />
        <div role="radiogroup" aria-label="Gender" className="flex gap-1.5">
          {(["male", "female"] as const).map((g) => (
            <button
              key={g}
              type="button"
              role="radio"
              aria-checked={genderValue === g}
              onClick={() => setGenderValue(genderValue === g ? null : g)}
              className={`min-h-[40px] flex-1 border-[1.5px] px-3 text-[11.5px] font-bold capitalize ${
                genderValue === g ? "border-ink bg-ink text-paper" : "border-line"
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-start gap-2.5 border-[1.5px] border-line px-3 py-2.5">
        <input
          type="checkbox"
          name="whatsappOptOut"
          checked={optOut}
          onChange={(e) => setOptOut(e.target.checked)}
          className="mt-0.5 h-4 w-4 flex-shrink-0"
        />
        <span className="text-[12px] leading-relaxed">
          <span className="font-bold">Do not send WhatsApp messages</span>
          <span className="block text-mute">
            This member will be excluded from reminders, receipts and bulk WhatsApp sends.
          </span>
        </span>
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
