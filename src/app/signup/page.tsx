"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  signUpForGym,
  resendConfirmationEmail,
  type SignUpState,
  type ResendConfirmationState,
} from "./actions";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RefreshIcon, AddIcon } from "@/core/ui/icons";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { RequiredMark } from "@/components/RequiredMark";

const initialState: SignUpState = { error: null, needsEmailConfirmation: false, email: null };
const initialResendState: ResendConfirmationState = { error: null, resent: false };

function CheckYourEmail({ email }: { email: string | null }) {
  const [resendState, resendAction, resendPending] = useActionState(resendConfirmationEmail, initialResendState);

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col items-center gap-4 border-[1.5px] border-ink bg-paper px-6 py-10 text-center">
        <span className="font-display text-lg">Check your email</span>
        <p className="text-[13px] leading-relaxed text-mute">
          We sent a confirmation link{email ? <> to <strong className="text-ink">{email}</strong></> : null}. Click
          it and we&apos;ll finish setting up your gym.
        </p>

        {email ? (
          <form action={resendAction} className="flex w-full flex-col items-center gap-2">
            <input type="hidden" name="email" value={email} />
            {resendState.resent ? (
              <p className="text-[11.5px] font-semibold text-mute">Sent again — check your inbox.</p>
            ) : null}
            {resendState.error ? (
              <p className="text-[11.5px] font-semibold text-accent">{resendState.error}</p>
            ) : null}
            <button
              type="submit"
              disabled={resendPending}
              className="flex items-center justify-center text-[11px] font-bold uppercase tracking-[0.12em] text-mute underline underline-offset-2 transition hover:text-ink disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={RefreshIcon} pending={resendPending}>
                {resendPending ? "Sending…" : "Resend the link"}
              </ButtonLabel>
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}

export default function SignUpPage() {
  const [state, formAction, pending] = useActionState(signUpForGym, initialState);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  if (state.needsEmailConfirmation) {
    return <CheckYourEmail email={state.email} />;
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
        <div className="flex flex-col gap-4 bg-ink px-6 py-8 text-paper">
          <BrandLockup />
          <h1 className="font-display text-[28px] leading-[1.05] tracking-[-0.03em]">
            Set up your gym.
          </h1>
          <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute3">
            Create an account and we&apos;ll get your first branch ready.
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

          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Gym name
              <RequiredMark />
            </span>
            <input
              name="gymName"
              placeholder="Iron Temple Fitness"
              required
              className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Email
              <RequiredMark />
            </span>
            <input
              name="email"
              type="email"
              autoComplete="username"
              placeholder="you@yourgym.com"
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
              prefixClassName="flex flex-shrink-0 items-center border-[1.5px] border-r-0 border-ink bg-sand px-3 text-sm font-bold text-mute"
              inputClassName="min-w-0 flex-1 border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Password
              <RequiredMark />
            </span>
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              minLength={8}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Confirm password
              <RequiredMark />
            </span>
            <input
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              minLength={8}
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              aria-invalid={passwordsMismatch}
              className={`w-full border-[1.5px] bg-paper px-3 py-3 text-sm text-ink outline-none transition-colors ${
                passwordsMismatch ? "border-accent" : "border-ink"
              }`}
            />
            {passwordsMismatch ? (
              <span className="text-[11px] font-medium text-accent">Passwords don&apos;t match.</span>
            ) : null}
          </label>

          {state.error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {state.error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={pending || passwordsMismatch}
            className="mt-1 flex w-full items-center justify-center bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
          >
            <ButtonLabel icon={AddIcon} pending={pending}>
              {pending ? "Creating…" : "Create my gym"}
            </ButtonLabel>
          </button>

          <Link
            href="/login"
            className="text-center text-[11px] font-medium text-mute transition-colors hover:text-ink"
          >
            Already have an account? Sign in
          </Link>
        </form>
      </div>
    </div>
  );
}
