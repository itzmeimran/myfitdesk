"use client";

import { useActionState } from "react";
import { requestPasswordReset, type RequestPasswordResetState } from "./actions";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { Button } from "@/components/Button";
import { RequiredMark } from "@/components/RequiredMark";
import { BackIcon, SendIcon } from "@/core/ui/icons";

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
          <Button variant="text" size="sm" icon={BackIcon} href="/login">
            Back to sign in
          </Button>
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

          <Button type="submit" variant="primary" fullWidth icon={SendIcon} pending={pending} pendingLabel="Sending…" className="mt-1">
            Send reset link
          </Button>

          <p className="text-center text-[11px] font-medium text-mute3">
            Signed in with a username, not an email? Ask your gym owner to reset it for you.
          </p>

          <Button variant="text" size="sm" icon={BackIcon} href="/login" className="self-center">
            Back to sign in
          </Button>
        </form>
      </div>
    </div>
  );
}
