"use client";

import { useActionState } from "react";
import { updateGymProfile, type UpdateGymProfileState } from "@/features/settings/actions";

const initialState: UpdateGymProfileState = { error: null };

export function GymProfileForm({
  name,
  timezone,
  currency,
}: {
  name: string;
  timezone: string;
  currency: string;
}) {
  const [state, formAction, pending] = useActionState(updateGymProfile, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Gym profile
      </span>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Name</span>
        <input
          name="name"
          defaultValue={name}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </label>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Timezone
          </span>
          <input
            name="timezone"
            defaultValue={timezone}
            required
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Currency
          </span>
          <input
            name="currency"
            defaultValue={currency}
            required
            maxLength={3}
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] uppercase outline-none focus:border-ink"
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
        className="bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        {pending ? "Saving…" : "Save gym profile"}
      </button>
    </form>
  );
}
