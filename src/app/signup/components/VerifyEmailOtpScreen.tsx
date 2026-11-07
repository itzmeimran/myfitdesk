"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  resendConfirmationEmail,
  verifySignupCode,
  type ResendConfirmationState,
  type VerifySignupCodeState,
} from "@/app/signup/actions";
import { OnboardingProgress } from "@/components/onboarding/OnboardingProgress";
import { OtpCodeInput, type OtpCodeInputHandle } from "@/components/OtpCodeInput";
import { Button } from "@/components/Button";
import { EmailIcon, RefreshIcon, SingleCheckIcon } from "@/core/ui/icons";

const initialResend: ResendConfirmationState = { error: null, resent: false };
const initialVerify: VerifySignupCodeState = { error: null };

function remaining(iso: string | null, now: number): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 1000));
}

function mmss(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Signup step 1b: enter the 6-digit code emailed to the owner. A code lasts
 * 15 minutes; a new one can be requested 5 minutes after the last and
 * replaces it. Both timers come from the server, so a refresh or a second
 * tab can't shorten the wait.
 */
export function VerifyEmailOtpScreen({
  email,
  resendAvailableAt,
  expiresAt,
  notice,
  error,
  onUseDifferentEmail,
}: {
  email: string;
  resendAvailableAt: string | null;
  expiresAt: string | null;
  notice?: string | null;
  error?: string | null;
  onUseDifferentEmail?: () => void;
}) {
  const [code, setCode] = useState("");
  const [timing, setTiming] = useState({ resendAvailableAt, expiresAt });
  const [now, setNow] = useState(() => Date.now());
  const [verifyState, verifyAction, verifying] = useActionState(verifySignupCode, initialVerify);
  const [resendState, resendAction, resending] = useActionState(resendConfirmationEmail, initialResend);
  const formRef = useRef<HTMLFormElement>(null);
  const otpRef = useRef<OtpCodeInputHandle>(null);

  // A resend answer carries the server's real timers; adopt them once.
  const [prevResend, setPrevResend] = useState(resendState);
  if (prevResend !== resendState) {
    setPrevResend(resendState);
    if (resendState.resendAvailableAt) {
      setTiming({ resendAvailableAt: resendState.resendAvailableAt, expiresAt: resendState.expiresAt ?? null });
    }
    if (resendState.resent) setCode("");
  }

  // A wrong code clears the boxes so the next attempt starts clean.
  const [prevVerify, setPrevVerify] = useState(verifyState);
  if (prevVerify !== verifyState) {
    setPrevVerify(verifyState);
    if (verifyState.error) setCode("");
  }

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    otpRef.current?.focus();
  }, [verifyState, resendState]);

  const resendIn = remaining(timing.resendAvailableAt, now);
  const expiresIn = remaining(timing.expiresAt, now);
  const hasCode = Boolean(timing.expiresAt);
  const expired = hasCode && expiresIn === 0;
  const busy = verifying || resending;
  const shownError = verifyState.error ?? resendState.error ?? (resendState === initialResend ? error : null);

  return (
    <div className="flex min-h-[100dvh] flex-col items-center px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex w-full max-w-sm flex-col gap-6 sm:max-w-md">
        <OnboardingProgress current={1} />

        <div className="flex flex-col gap-5 border-[1.5px] border-ink bg-paper px-6 py-8 sm:px-8">
          <div className="flex flex-col items-center gap-3 text-center">
            <span className="flex h-14 w-14 items-center justify-center border-[1.5px] border-ink bg-sand text-ink" aria-hidden>
              <EmailIcon size={26} />
            </span>
            <h1 className="font-display text-[24px] leading-[1.05] tracking-[-0.03em]">Enter your code.</h1>
            <p className="text-[13px] leading-relaxed text-mute">
              {hasCode ? "We emailed a 6-digit verification code to" : "We'll email a 6-digit verification code to"}
            </p>
            <p className="break-all text-[14px] font-bold text-ink">{email}</p>
          </div>

          {notice && resendState === initialResend ? (
            <p className="border-[1.5px] border-ink bg-sand px-3 py-2 text-[12px] leading-relaxed text-ink" role="status">
              {notice}
            </p>
          ) : null}

          <form ref={formRef} action={verifyAction} className="flex flex-col gap-3">
            <input type="hidden" name="email" value={email} />
            <OtpCodeInput
              ref={otpRef}
              name="code"
              value={code}
              onChange={setCode}
              onComplete={() => requestAnimationFrame(() => formRef.current?.requestSubmit())}
              disabled={busy || !hasCode || expired}
              invalid={Boolean(verifyState.error)}
            />
            <p className="text-center text-[11.5px] text-mute" aria-live="polite">
              {!hasCode
                ? "Request a code to continue."
                : expired
                  ? "This code has expired. Request a new one."
                  : `Code expires in ${mmss(expiresIn)}`}
            </p>
            <Button
              type="submit"
              variant="primary"
              fullWidth
              icon={SingleCheckIcon}
              disabled={code.length !== 6 || !hasCode || expired || resending}
              pending={verifying}
              pendingLabel="Verifying…"
            >
              Verify email
            </Button>
          </form>

          {shownError ? (
            <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {shownError}
            </p>
          ) : null}

          <form action={resendAction} className="flex flex-col items-center gap-1.5">
            <input type="hidden" name="email" value={email} />
            <Button
              type="submit"
              variant="text"
              size="sm"
              icon={RefreshIcon}
              disabled={busy || resendIn > 0}
              pending={resending}
              pendingLabel="Sending…"
            >
              {resendIn > 0 ? `Resend code in ${mmss(resendIn)}` : hasCode ? "Resend code" : "Send code"}
            </Button>
            {resendState.resent ? (
              <p className="text-[11.5px] font-medium text-mute" role="status">
                New code sent. Earlier codes no longer work.
              </p>
            ) : null}
            <p className="text-center text-[11px] leading-relaxed text-mute3">
              Can&apos;t find it? Check your spam or promotions folder.
            </p>
          </form>

          {onUseDifferentEmail ? (
            <div className="flex justify-center border-t-[1.5px] border-line pt-4">
              <Button variant="text" size="sm" icon={EmailIcon} onClick={onUseDifferentEmail}>
                Use a different email
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
