"use client";

import Link from "next/link";
import { Suspense, useActionState, useState } from "react";
import { useSearchParams } from "next/navigation";
import { signUpForGym, type SignUpState } from "./actions";
import { VerifyEmailScreen } from "./components/VerifyEmailScreen";
import { VerifyEmailOtpScreen } from "./components/VerifyEmailOtpScreen";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { Button } from "@/components/Button";
import { AddMemberIcon } from "@/core/ui/icons";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";
import { OnboardingProgress } from "@/components/onboarding/OnboardingProgress";
import onboardingStyles from "@/components/onboarding/OnboardingForm.module.css";

const initialState: SignUpState = { error: null, needsEmailConfirmation: false, email: null };

const fieldLabelClass = "text-[9px] font-bold uppercase tracking-[0.14em] text-mute";
const fieldClass = "w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none";

/**
 * Screen 1 — "Create Account". Gym name is deliberately not asked here —
 * see signUpForGym's own comment — it's collected exactly once, on the Gym
 * Setup screen. Once the account is created it swaps to
 * VerifyEmailOtpScreen (still step 1 of the progress indicator) to enter the
 * 6-digit code that was emailed. VerifyEmailScreen (a confirmation link) is
 * only the fallback for a deployment without Resend email.
 */
export default function SignUpPage() {
  return (
    <Suspense fallback={null}>
      <SignUpForm />
    </Suspense>
  );
}

function SignUpForm() {
  const [state, formAction, pending] = useActionState(signUpForGym, initialState);
  const verifyParam = useSearchParams().get("verify")?.trim().toLowerCase() ?? "";
  const verifyEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifyParam) ? verifyParam : null;
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  // "Use a different email" on the verify screen comes back here without
  // losing the fact that a real submission already happened — tracked
  // separately from `state` (which useActionState owns) so a fresh
  // successful submission always shows the verify screen again, even after
  // this was set.
  const [useAnotherEmail, setUseAnotherEmail] = useState(false);
  const [prevState, setPrevState] = useState(state);
  if (prevState !== state) {
    setPrevState(state);
    if (state.needsEmailConfirmation) setUseAnotherEmail(false);
  }

  if (state.needsEmailConfirmation && !useAnotherEmail) {
    if (state.verification === "otp" && state.email) {
      return (
        <VerifyEmailOtpScreen
          key={`${state.email}:${state.resendAvailableAt ?? ""}`}
          email={state.email}
          resendAvailableAt={state.resendAvailableAt ?? null}
          expiresAt={state.expiresAt ?? null}
          notice={state.notice}
          error={state.error}
          onUseDifferentEmail={() => setUseAnotherEmail(true)}
        />
      );
    }
    return <VerifyEmailScreen email={state.email} onUseDifferentEmail={() => setUseAnotherEmail(true)} />;
  }

  // Arriving from sign-in with an unverified account: go straight to the
  // code screen; the owner sends themselves a fresh code from there.
  if (verifyEmail && !state.needsEmailConfirmation && !useAnotherEmail) {
    return (
      <VerifyEmailOtpScreen
        email={verifyEmail}
        resendAvailableAt={null}
        expiresAt={null}
        onUseDifferentEmail={() => setUseAnotherEmail(true)}
      />
    );
  }

  return (
    <div
      className="flex min-h-[100dvh] items-center justify-center px-4 py-8 sm:px-6 sm:py-10"
      style={{
        paddingTop: "max(2rem, env(safe-area-inset-top))",
        paddingBottom: "max(2rem, env(safe-area-inset-bottom))",
      }}
    >
      <div className="flex w-full max-w-sm flex-col gap-5 sm:max-w-[420px]">
        <OnboardingProgress current={1} />

        <div className="flex w-full flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
          <div className="flex flex-col gap-3 bg-ink px-6 py-7 text-paper sm:px-7">
            <BrandLockup />
            <h1 className="font-display text-[26px] leading-[1.05] tracking-[-0.03em] sm:text-[28px]">
              Create your account.
            </h1>
            <p className="max-w-[300px] text-[12.5px] leading-relaxed text-mute3">
              Get started with MyFitDesk and set up your gym in just a few minutes.
            </p>
          </div>

          <form action={formAction} aria-busy={pending} className={`${onboardingStyles.form} flex flex-col gap-4 p-6 sm:p-7`}>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1.5">
                <span className={fieldLabelClass}>
                  First name
                  <RequiredMark />
                </span>
                <input
                  name="firstName"
                  autoComplete="given-name"
                  placeholder="Meera"
                  required
                  disabled={pending}
                  className={fieldClass}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={fieldLabelClass}>Last name</span>
                <input
                  name="lastName"
                  autoComplete="family-name"
                  placeholder="Joshi"
                  disabled={pending}
                  className={fieldClass}
                />
              </label>
            </div>

            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>
                Email
                <RequiredMark />
              </span>
              <input
                name="email"
                type="email"
                autoComplete="username"
                placeholder="you@yourgym.com"
                required
                disabled={pending}
                className={fieldClass}
              />
              <span className="text-[10.5px] text-mute3">We&apos;ll email a 6-digit code to verify this address.</span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>
                Owner phone <span className="normal-case tracking-normal text-mute3">(optional)</span>
              </span>
              <PhoneInputIN
                name="phone"
                prefixClassName="flex flex-shrink-0 items-center border-[1.5px] border-r-0 border-ink bg-sand px-3 text-sm font-bold text-mute"
                inputClassName="min-w-0 flex-1 border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>
                Password
                <RequiredMark />
              </span>
              <PasswordField
                name="password"
                label="Password"
                autoComplete="new-password"
                placeholder="••••••••"
                minLength={8}
                required
                disabled={pending}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <span className="text-[10.5px] text-mute3">Minimum 8 characters</span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>
                Confirm password
                <RequiredMark />
              </span>
              <PasswordField
                name="confirmPassword"
                label="Confirm password"
                autoComplete="new-password"
                placeholder="••••••••"
                minLength={8}
                required
                disabled={pending}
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

            <label className="flex items-start gap-2.5 pt-1">
              <input
                type="checkbox"
                name="termsAccepted"
                required
                disabled={pending}
                className="mt-0.5 h-4 w-4 flex-shrink-0 border-[1.5px] border-ink accent-accent"
              />
              <span className="text-[11.5px] leading-relaxed text-mute">
                I agree to the{" "}
                <Link href="/terms" target="_blank" className="font-semibold text-ink underline decoration-mute3 underline-offset-2 hover:decoration-ink">
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link href="/privacy" target="_blank" className="font-semibold text-ink underline decoration-mute3 underline-offset-2 hover:decoration-ink">
                  Privacy Policy
                </Link>
              </span>
            </label>

            {state.error ? (
              <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {state.error}
              </p>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              fullWidth
              icon={AddMemberIcon}
              disabled={passwordsMismatch}
              pending={pending}
              pendingLabel="Creating account…"
              className="mt-1"
            >
              Create account
            </Button>

            <p className="text-center text-[11px] font-medium text-mute">
              Already have an account?{" "}
              <Link
                href="/login"
                className="font-semibold text-ink underline decoration-mute3 underline-offset-2 transition-colors hover:decoration-ink"
              >
                Sign in
              </Link>
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
