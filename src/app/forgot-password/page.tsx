"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestPasswordReset, type RequestPasswordResetState } from "./actions";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { SendIcon } from "@/core/ui/icons";

const initialState: RequestPasswordResetState = { error: null, sent: false };

export default function ForgotPasswordPage() {
  const [state, formAction, pending] = useActionState(requestPasswordReset, initialState);

  if (state.sent) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 py-10">
        <div className="flex w-full max-w-sm flex-col items-center gap-4 border-[1.5px] border-ink bg-paper px-6 py-10 text-center">
          <span className="font-display text-lg">Check your email</span>
          <p className="text-[13px] leading-relaxed text-mute">
            If that email belongs to a MyFitDesk account, we&apos;ve sent a link to reset the password. It expires
            soon and can only be used once.
          </p>
          <Link
            href="/login"
            className="text-[11px] font-bold uppercase tracking-[0.12em] text-mute underline underline-offset-2 transition hover:text-ink"
          >
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
        <div className="flex flex-col gap-4 bg-ink px-6 py-8 text-paper">
          <BrandLockup />
          <h1 className="font-display text-[28px] leading-[1.05] tracking-[-0.03em]">Reset your password.</h1>
          <p className="max-w-[260px] text-[12.5px] leading-relaxed text-mute3">
            Enter your account email and we&apos;ll send you a link to set a new password.
          </p>
        </div>

        <form action={formAction} className="flex flex-col gap-4 p-6">
          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Email
              <RequiredMark />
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
            <ButtonLabel icon={SendIcon} pending={pending}>
              {pending ? "Sending…" : "Send reset link"}
            </ButtonLabel>
          </button>

          <p className="text-center text-[11px] font-medium text-mute3">
            Signed in with a username, not an email? Ask your gym owner to reset it for you.
          </p>

          <Link href="/login" className="text-center text-[11px] font-medium text-mute transition-colors hover:text-ink">
            Back to sign in
          </Link>
        </form>
      </div>
    </div>
  );
}
