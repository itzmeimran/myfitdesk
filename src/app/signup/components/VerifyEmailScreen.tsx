"use client";

import { useActionState, useEffect, useState } from "react";
import { resendConfirmationEmail, type ResendConfirmationState } from "@/app/signup/actions";
import { signOut } from "@/features/auth/actions";
import { OnboardingProgress } from "@/components/onboarding/OnboardingProgress";
import { SubmitButton } from "@/components/SubmitButton";
import { ButtonLabel } from "@/components/ButtonLabel";
import { EmailIcon, RefreshIcon, SignOutIcon } from "@/core/ui/icons";

const initialResendState: ResendConfirmationState = { error: null, resent: false };
const RESEND_COOLDOWN_SECONDS = 30;

/**
 * Screen 2 of onboarding — "Verify Email". Kept inside /signup's own route
 * (a local state swap in page.tsx) rather than a separate URL: there is
 * nothing to bookmark or revisit here, and moving the address bar mid-signup
 * would only cost the in-memory `email`/resend state for no benefit. The
 * progress indicator stays on step 1 ("Account") per the spec's own
 * instruction — this is a sub-state of creating an account, not a distinct
 * step.
 */
export function VerifyEmailScreen({
  email,
  onUseDifferentEmail,
}: {
  email: string | null;
  onUseDifferentEmail: () => void;
}) {
  const [resendState, resendAction, resendPending] = useActionState(resendConfirmationEmail, initialResendState);
  const [cooldown, setCooldown] = useState(0);

  // Same "adjust state during render" pattern as LoginForm's own resend
  // notice: starting the cooldown is state derived from the previous
  // render's result, not a synchronization with an external system, so it
  // belongs here rather than in an effect keyed on resendState.
  const [prevResendState, setPrevResendState] = useState(resendState);
  if (prevResendState !== resendState) {
    setPrevResendState(resendState);
    if (resendState.resent) setCooldown(RESEND_COOLDOWN_SECONDS);
  }

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const canResend = !resendPending && cooldown <= 0;

  return (
    <div className="flex min-h-[100dvh] flex-col items-center px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex w-full max-w-sm flex-col gap-6 sm:max-w-md">
        <OnboardingProgress current={1} />

        <div className="flex flex-col items-center gap-4 border-[1.5px] border-ink bg-paper px-6 py-10 text-center sm:px-10">
          <span
            className="flex h-14 w-14 items-center justify-center border-[1.5px] border-ink bg-sand text-ink"
            aria-hidden
          >
            <EmailIcon size={26} />
          </span>

          <div className="flex flex-col gap-2">
            <h1 className="font-display text-[24px] leading-[1.05] tracking-[-0.03em]">Check your email.</h1>
            <p className="text-[13px] leading-relaxed text-mute">
              We&apos;ve sent a verification link to:
            </p>
            {email ? <p className="text-[14px] font-bold text-ink">{email}</p> : null}
            <p className="text-[13px] leading-relaxed text-mute">
              Click the link in the email to continue setting up your gym.
            </p>
          </div>

          {email ? (
            <form action={resendAction} className="flex w-full flex-col items-center gap-2">
              <input type="hidden" name="email" value={email} />
              <button
                type="submit"
                disabled={!canResend}
                className="flex items-center justify-center text-[11px] font-bold uppercase tracking-[0.12em] text-ink underline decoration-mute3 underline-offset-2 transition hover:text-accent hover:decoration-accent disabled:pointer-events-none disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <ButtonLabel icon={RefreshIcon} pending={resendPending}>
                  {resendPending
                    ? "Resending…"
                    : cooldown > 0
                      ? `Resend available in ${cooldown}s`
                      : "Resend email"}
                </ButtonLabel>
              </button>
              {resendState.resent ? (
                <p className="text-[11.5px] font-medium text-mute" role="status">
                  Sent — check your inbox.
                </p>
              ) : null}
              {resendState.error ? (
                <p className="text-[11.5px] font-medium text-accent" role="alert">
                  {resendState.error}
                </p>
              ) : null}
            </form>
          ) : null}

          <p className="text-[11px] leading-relaxed text-mute3">
            Didn&apos;t receive it? Check your spam or promotions folder.
          </p>

          <div className="mt-2 flex w-full flex-col items-center gap-2 border-t-[1.5px] border-line pt-4">
            <button
              type="button"
              onClick={onUseDifferentEmail}
              className="text-[11px] font-medium text-mute underline decoration-mute3 underline-offset-2 transition hover:text-ink hover:decoration-ink"
            >
              Use a different email
            </button>
            <form action={signOut}>
              <SubmitButton
                icon={SignOutIcon}
                pendingLabel="Signing out…"
                className="text-[11px] font-medium text-mute transition-colors hover:text-ink"
              >
                Sign out
              </SubmitButton>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
