"use client";

import { useActionState, useEffect, useState } from "react";
import { resendConfirmationEmail, type ResendConfirmationState } from "@/app/signup/actions";
import { signOut } from "@/features/auth/actions";
import { OnboardingShell, OnboardingHeading } from "@/components/onboarding/OnboardingShell";
import { SubmitButton } from "@/components/SubmitButton";
import { Button } from "@/components/Button";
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
    <OnboardingShell current={1}>
      <div className="flex flex-col gap-5">
        <OnboardingHeading title="Verify your email">
          We sent a verification link to{" "}
          {email ? <strong className="font-semibold text-ink">{email}</strong> : "your email"}. Open it to continue
          setting up your gym.
        </OnboardingHeading>

        {email ? (
          <form action={resendAction} className="flex flex-col gap-2">
            <input type="hidden" name="email" value={email} />
            <Button
              type="submit"
              variant="primary"
              fullWidth
              icon={RefreshIcon}
              disabled={!canResend}
              pending={resendPending}
              pendingLabel="Resending…"
            >
              {cooldown > 0 ? `Resend available in ${cooldown}s` : "Resend email"}
            </Button>
            {resendState.resent ? (
              <p className="text-[13px] text-mute" role="status">
                Sent — check your inbox.
              </p>
            ) : null}
            {resendState.error ? (
              <p className="text-[13px] font-medium text-accent" role="alert">
                {resendState.error}
              </p>
            ) : null}
          </form>
        ) : null}

        <p className="text-[13px] leading-normal text-mute2">
          Didn&apos;t receive it? Check your spam or promotions folder.
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
          <Button variant="text" size="sm" icon={EmailIcon} onClick={onUseDifferentEmail}>
            Change email
          </Button>
          <form action={signOut}>
            <SubmitButton variant="text" size="sm" icon={SignOutIcon} pendingLabel="Signing out…">
              Sign out
            </SubmitButton>
          </form>
        </div>
      </div>
    </OnboardingShell>
  );
}
