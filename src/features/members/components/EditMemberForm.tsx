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
  // Controlled, not `defaultValue` — on iPad/iPhone Safari, a form whose
  // fields look like a "create account" group (name + phone + email
  // together) can trigger Safari's own AutoFill/Strong-Password heuristics,
  // which blanks the fields it decides to manage right after they mount —
  // confirmed live: a debug dump of these exact props showed the real name/
  // phone/email while the inputs sitting right below it rendered empty, with
  // Safari's AutoFill (key/card/location) suggestion bar appearing over the
  // keyboard. A plain `defaultValue` only ever writes the DOM once, at
  // mount, and never fights back if something external clears it afterward.
  // Real React state does: every render re-asserts `value`, so even if
  // Safari blanks the DOM the instant after mount, the next re-render (the
  // gender/opt-out toggles alone guarantee at least one) writes the correct
  // value straight back.
  const [firstNameValue, setFirstNameValue] = useState(firstName);
  const [lastNameValue, setLastNameValue] = useState(lastName ?? "");
  const [emailValue, setEmailValue] = useState(email ?? "");
  const [phoneDigits, setPhoneDigits] = useState(() => phone?.replace(/\D/g, "").slice(-10) ?? "");
  // A controlled input self-heals on its NEXT render if something external
  // (Safari's own AutoFill) clears the DOM value directly — React re-syncs
  // the node to its tracked `value` on every commit, confirmed directly
  // against this exact scenario. This forces that one guaranteed extra
  // render shortly after mount, rather than leaving the self-heal to
  // whichever state change happens to fire first (or never, if the person
  // never touches gender/opt-out before looking at the form).
  const [, forceResync] = useState(0);
  useEffect(() => {
    const id = setTimeout(() => forceResync((n) => n + 1), 120);
    return () => clearTimeout(id);
  }, []);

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
          value={firstNameValue}
          onChange={(e) => setFirstNameValue(e.target.value)}
          autoComplete="given-name"
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] text-ink outline-none focus:border-ink"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Last name <span className="font-normal normal-case tracking-normal text-mute">— optional</span>
        </span>
        <input
          name="lastName"
          value={lastNameValue}
          onChange={(e) => setLastNameValue(e.target.value)}
          autoComplete="family-name"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] text-ink outline-none focus:border-ink"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Mobile number
          <RequiredMark />
        </span>
        <PhoneInputIN name="phone" value={phoneDigits} onChange={setPhoneDigits} required />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Email <span className="font-normal normal-case tracking-normal text-mute">— optional</span>
        </span>
        <input
          name="email"
          value={emailValue}
          onChange={(e) => setEmailValue(e.target.value)}
          autoComplete="email"
          placeholder="for receipts"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] text-ink outline-none focus:border-ink"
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
