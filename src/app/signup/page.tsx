"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { signUpForGym, type SignUpState } from "./actions";
import { VerifyEmailScreen } from "./components/VerifyEmailScreen";
import { Button } from "@/components/Button";
import { NextIcon } from "@/core/ui/icons";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";
import { OnboardingShell, OnboardingHeading, onboardingInput, onboardingLabel } from "@/components/onboarding/OnboardingShell";
import onboardingStyles from "@/components/onboarding/OnboardingForm.module.css";

const initialState: SignUpState = { error: null, needsEmailConfirmation: false, email: null };

const fieldLabelClass = onboardingLabel;
const fieldClass = onboardingInput;

/**
 * Screen 1 — "Create Account". Gym name is deliberately not asked here —
 * see signUpForGym's own comment — it's collected exactly once, on the Gym
 * Setup screen. Swaps to VerifyEmailScreen (still step 1 of the progress
 * indicator) the moment the account is created and a confirmation link is
 * sent.
 */
export default function SignUpPage() {
  const [state, formAction, pending] = useActionState(signUpForGym, initialState);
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
    return <VerifyEmailScreen email={state.email} onUseDifferentEmail={() => setUseAnotherEmail(true)} />;
  }

  return (
    <OnboardingShell current={1}>
      <div className="flex flex-col gap-5">
        <OnboardingHeading title="Create your account">Set up your gym in a few minutes.</OnboardingHeading>

          <form action={formAction} aria-busy={pending} className={`${onboardingStyles.form} flex flex-col gap-5`}>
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
              <span className="text-[13px] text-mute2">We&apos;ll send a verification link to this email.</span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>
                Owner phone <span className="normal-case tracking-normal text-mute3">(optional)</span>
              </span>
              <PhoneInputIN
                name="phone"
                prefixClassName="flex h-12 flex-shrink-0 items-center border border-r-0 border-[#d9cfc3] bg-sand px-3 text-base text-mute"
                inputClassName={`min-w-0 flex-1 ${fieldClass}`}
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
                className={fieldClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <span className="text-[13px] text-mute2">Minimum 8 characters</span>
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
                className={`h-12 border bg-white px-3.5 text-base text-ink outline-none ${
                  passwordsMismatch ? "border-accent" : "border-[#d9cfc3]"
                }`}
              />
              {passwordsMismatch ? (
                <span className="text-[13px] text-accent">Passwords don&apos;t match.</span>
              ) : null}
            </label>

            <label className="flex items-start gap-2.5 pt-1">
              <input
                type="checkbox"
                name="termsAccepted"
                required
                disabled={pending}
                className="mt-0.5 h-[18px] w-[18px] flex-shrink-0 accent-accent"
              />
              <span className="text-sm leading-normal text-mute">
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
              <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[13px] font-medium text-accent">
                {state.error}
              </p>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              fullWidth
              icon={NextIcon}
              disabled={passwordsMismatch}
              pending={pending}
              pendingLabel="Creating account…"
              className="mt-1"
            >
              Continue
            </Button>

            <p className="text-center text-sm text-mute">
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
    </OnboardingShell>
  );
}
