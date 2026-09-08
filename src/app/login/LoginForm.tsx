"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signIn, type SignInState } from "@/features/auth/actions";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { SignInIcon } from "@/core/ui/icons";

const initialState: SignInState = { error: null };

export function LoginForm({ authErrorMessage }: { authErrorMessage: string | null }) {
  const [state, formAction, pending] = useActionState(signIn, initialState);

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
        <div className="flex flex-col gap-4 bg-ink px-6 py-8 text-paper">
          <BrandLockup />
          <h1 className="font-display text-[28px] leading-[1.05] tracking-[-0.03em]">
            Run your floor.
          </h1>
          <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute3">
            Sign in to check members, dues and payments.
          </p>
        </div>

        <form action={formAction} className="flex flex-col gap-4 p-6">
          {authErrorMessage ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {authErrorMessage}
            </p>
          ) : null}

          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Email or username
              <RequiredMark />
            </span>
            <input
              name="email"
              type="text"
              autoComplete="username"
              placeholder="owner@fitdesk.demo"
              // Keyed on the returned value so React re-mounts the input
              // with it after a failed attempt (audit L-7). Without this a
              // wrong password cleared the email too, so every retry meant
              // typing both again — on the screen where people are already
              // unsure which of the two they got wrong.
              key={state.email ?? ""}
              defaultValue={state.email ?? ""}
              required
              className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              <span>
                Password
                <RequiredMark />
              </span>
              <Link
                href="/forgot-password"
                className="normal-case tracking-normal text-mute3 transition-colors hover:text-ink"
              >
                Forgot password?
              </Link>
            </span>
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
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
            className="flex items-center justify-center mt-1 w-full bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
          >
            <ButtonLabel icon={SignInIcon} pending={pending}>
              {pending ? "Signing in…" : "Sign in"}
            </ButtonLabel>
          </button>

          <Link
            href="/signup"
            className="text-center text-[11px] font-medium text-mute transition-colors hover:text-ink"
          >
            New gym? Create an account
          </Link>
        </form>
      </div>
    </div>
  );
}
