"use client";

import { useActionState } from "react";
import { acceptInvitation, type AcceptInviteState } from "./actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";
import { ConfirmIcon } from "@/core/ui/icons";

const initialState: AcceptInviteState = { error: null };

function LabelledPasswordField({
  name,
  label,
  autoComplete,
}: {
  name: string;
  label: string;
  autoComplete: string;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
        {label}
        <RequiredMark />
      </span>
      <PasswordField name={name} label={label} autoComplete={autoComplete} placeholder="••••••••" minLength={8} required />
    </label>
  );
}

export function AcceptInviteForm({
  organizationName,
  role,
}: {
  organizationName: string;
  role: "owner" | "staff" | "trainer";
}) {
  const [state, formAction, pending] = useActionState(acceptInvitation, initialState);

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
        <div className="flex flex-col gap-4 bg-ink px-6 py-8 text-paper">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center bg-hi text-[11px] font-bold text-ink">
              FD
            </span>
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-hi">
              FitDesk Ops
            </span>
          </div>
          <h1 className="font-display text-[26px] leading-[1.05] tracking-[-0.03em]">
            Join {organizationName}
          </h1>
          <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute3">
            You&apos;ve been invited as {role === "owner" ? "an owner" : role === "trainer" ? "a trainer" : "staff"}.
            Set a password to finish joining.
          </p>
        </div>

        <form action={formAction} className="flex flex-col gap-4 p-6">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1.5">
              <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
                First name
                <RequiredMark />
              </span>
              <input
                name="firstName"
                autoComplete="given-name"
                placeholder="Meera"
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
                autoComplete="family-name"
                placeholder="Joshi"
                className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
              />
            </label>
          </div>

          <LabelledPasswordField name="password" label="New password" autoComplete="new-password" />
          <LabelledPasswordField name="confirmPassword" label="Confirm password" autoComplete="new-password" />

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
              {pending ? "Joining…" : "Set password & join"}
            </ButtonLabel>
          </button>
        </form>
      </div>
    </div>
  );
}
