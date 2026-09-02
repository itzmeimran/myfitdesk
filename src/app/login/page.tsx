"use client";

import Image from "next/image";
import Link from "next/link";
import { useActionState } from "react";
import { signIn, type SignInState } from "@/features/auth/actions";

const initialState: SignInState = { error: null };

export default function LoginPage() {
  const [state, formAction, pending] = useActionState(signIn, initialState);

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
            Run your floor.
          </h1>
          <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute3">
            Sign in to check members, dues and payments.
          </p>
        </div>

        <form action={formAction} className="flex flex-col gap-4 p-6">
          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Email
            </span>
            <input
              name="email"
              type="email"
              autoComplete="username"
              placeholder="owner@fitdesk.demo"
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
            className="mt-1 w-full bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi disabled:opacity-60"
          >
            {pending ? "Signing in…" : "Sign in"}
          </button>

          <Link
            href="/signup"
            className="text-center text-[11px] font-medium text-mute hover:text-ink"
          >
            New gym? Create an account
          </Link>
        </form>
      </div>
    </div>
  );
}
