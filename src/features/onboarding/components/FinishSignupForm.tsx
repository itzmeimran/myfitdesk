"use client";

import { useActionState } from "react";
import { completeGymSignup, type FinishSignupState } from "@/features/onboarding/actions";

const initialState: FinishSignupState = { error: null };

export function FinishSignupForm({ defaultGymName }: { defaultGymName: string }) {
  const [state, formAction, pending] = useActionState(completeGymSignup, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-4 p-6">
      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Gym name
        </span>
        <input
          name="gymName"
          defaultValue={defaultGymName}
          required
          className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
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
        className="mt-1 w-full bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
      >
        {pending ? "Setting up…" : "Finish setup"}
      </button>
    </form>
  );
}
