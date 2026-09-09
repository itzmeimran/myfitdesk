"use client";

import { useActionState } from "react";
import { completeGymSignup, type FinishSignupState } from "@/features/onboarding/actions";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { ConfirmIcon } from "@/core/ui/icons";

const initialState: FinishSignupState = { error: null };

export function FinishSignupForm({
  defaultGymName,
  defaultFirstName,
  defaultLastName,
  defaultPhone,
}: {
  defaultGymName: string;
  defaultFirstName: string;
  defaultLastName: string;
  defaultPhone: string;
}) {
  const [state, formAction, pending] = useActionState(completeGymSignup, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-4 p-6">
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            First name
            <RequiredMark />
          </span>
          <input
            name="firstName"
            // `key` is load-bearing: React resets an uncontrolled field once a
            // form Action completes, so re-keying on the echoed submission is
            // what puts the user's own text back after a rejected submit.
            key={`firstName:${state.values?.firstName ?? defaultFirstName}`}
            defaultValue={state.values?.firstName ?? defaultFirstName}
            autoComplete="given-name"
            required
            className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Last name
          </span>
          <input
            name="lastName"
            key={`lastName:${state.values?.lastName ?? defaultLastName}`}
            defaultValue={state.values?.lastName ?? defaultLastName}
            autoComplete="family-name"
            className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Gym name
          <RequiredMark />
        </span>
        <input
          name="gymName"
          key={`gymName:${state.values?.gymName ?? defaultGymName}`}
          defaultValue={state.values?.gymName ?? defaultGymName}
          required
          className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Phone <span className="normal-case tracking-normal text-mute3">(optional)</span>
        </span>
        <PhoneInputIN
          name="phone"
          key={`phone:${state.values?.phone ?? defaultPhone}`}
          defaultValue={state.values?.phone ?? defaultPhone}
          prefixClassName="flex flex-shrink-0 items-center border-[1.5px] border-r-0 border-ink bg-sand px-3 text-sm font-bold text-mute"
          inputClassName="min-w-0 flex-1 border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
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
        className="flex items-center justify-center mt-1 w-full bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={ConfirmIcon} pending={pending}>
          {pending ? "Setting up…" : "Finish setup"}
        </ButtonLabel>
      </button>
    </form>
  );
}
