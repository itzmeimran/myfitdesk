"use client";

import Image from "next/image";
import Link from "next/link";
import { useActionState } from "react";
import { signUpForGym, type SignUpState } from "@/features/auth/actions";

const initialState: SignUpState = { error: null, needsEmailConfirmation: false };

export default function SignUpPage() {
  const [state, formAction, pending] = useActionState(signUpForGym, initialState);

  if (state.needsEmailConfirmation) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 py-10">
        <div className="flex w-full max-w-sm flex-col items-center gap-3 border-[1.5px] border-ink bg-paper px-6 py-10 text-center">
          <span className="font-display text-lg">Check your email</span>
          <p className="text-[13px] leading-relaxed text-mute">
            We sent you a confirmation link. Click it and we&apos;ll finish setting up your gym.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
        <div className="flex flex-col gap-4 bg-ink px-6 py-8 text-paper">
          <Image
            src="/brand/myfitdesk-lockup-dark.png"
            alt="MyFitDesk"
            width={1156}
            height={404}
            priority
            className="h-7 w-auto"
          />
          <h1 className="font-display text-[28px] leading-[1.05] tracking-[-0.03em]">
            Set up your gym.
          </h1>
          <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute3">
            Create an account and we&apos;ll get your first branch ready.
          </p>
        </div>

        <form action={formAction} className="flex flex-col gap-4 p-6">
          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Gym name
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
              Password
            </span>
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              minLength={8}
              required
              className="w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Confirm password
            </span>
            <input
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              minLength={8}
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
            className="mt-1 w-full bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi disabled:opacity-60"
          >
            {pending ? "Creating…" : "Create my gym"}
          </button>

          <Link
            href="/login"
            className="text-center text-[11px] font-medium text-mute hover:text-ink"
          >
            Already have an account? Sign in
          </Link>
        </form>
      </div>
    </div>
  );
}
