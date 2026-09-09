"use client";

import { useActionState, useEffect, useRef } from "react";
import { completeGymSignup, type FinishSignupState } from "@/features/onboarding/actions";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { ConfirmIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const initialState: FinishSignupState = { error: null };

/**
 * Everything here was already collected on /signup and stashed in the new
 * user's metadata purely to survive the wait for the confirmation email to
 * be clicked (possibly on a different device) — there is nothing left for
 * the person to decide on this screen, so it submits itself instead of
 * making them retype/re-confirm data they just entered. Falls back to a
 * normal editable form only when required data is missing (an older
 * account whose metadata predates this, or a signup that never captured a
 * name) or when the automatic attempt itself comes back with an error.
 */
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
  const formRef = useRef<HTMLFormElement>(null);
  const autoSubmitted = useRef(false);

  const hasRequiredData = defaultFirstName.trim().length > 0 && defaultGymName.trim().length > 0;
  // A failed auto-submit reveals the editable form so the person can fix
  // whatever's wrong and retry by hand — derived straight from the action's
  // own result rather than tracked in separate state that could drift from it.
  const showForm = !hasRequiredData || Boolean(state.error);

  useEffect(() => {
    if (hasRequiredData && !autoSubmitted.current) {
      autoSubmitted.current = true;
      formRef.current?.requestSubmit();
    }
  }, [hasRequiredData]);

  if (!showForm) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-10">
        <SpinnerIcon size={ICON_SIZE.button * 1.5} className="animate-spin text-mute" aria-hidden />
        <p className="text-[12.5px] font-medium text-mute">Setting up your gym…</p>
        <form ref={formRef} action={formAction} className="hidden" aria-hidden>
          <input type="hidden" name="firstName" value={defaultFirstName} />
          <input type="hidden" name="lastName" value={defaultLastName} />
          <input type="hidden" name="gymName" value={defaultGymName} />
          <input type="hidden" name="phone" value={defaultPhone} />
        </form>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4 p-6">
      {state.error ? (
        <p className="text-[12.5px] leading-relaxed text-mute">
          We couldn&apos;t finish setting up your gym automatically — check these details and try
          again.
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            First name
            <RequiredMark />
          </span>
          <input
            name="firstName"
            defaultValue={defaultFirstName}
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
            defaultValue={defaultLastName}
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
          defaultValue={defaultGymName}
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
          defaultValue={defaultPhone}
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
