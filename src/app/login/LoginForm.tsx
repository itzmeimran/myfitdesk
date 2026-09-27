"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { signIn, type SignInState } from "@/features/auth/actions";
import { resendConfirmationEmail, type ResendConfirmationState } from "@/app/signup/actions";
import { LEGAL_CONTACT_EMAIL } from "@/app/(legal)/LegalPage";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";
import { SignInIcon, RefreshIcon, WarningIcon, WhatsAppIcon } from "@/core/ui/icons";
import { WhatsAppLoginPanel } from "./WhatsAppLoginPanel";

const initialState: SignInState = { error: null };
const initialResendState: ResendConfirmationState = { error: null, resent: false };
const RESEND_COOLDOWN_SECONDS = 30;

// Deliberately no `outline-none` here: Tailwind v4's `outline` utilities all
// read one shared `--tw-outline-style` custom property, so pairing an
// unconditional `outline-none` with `focus-visible:outline-*` zeroes that
// variable permanently and silently kills the focus-visible ring — caught
// by testing the compiled CSS/computed style directly, not by eye. Modern
// browsers already withhold the outline on a plain mouse-focus natively
// (that's what `:focus-visible` exists for), so nothing needs to suppress
// it here.
const FIELD_CLASS =
  "w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink transition-colors placeholder:text-mute3 focus-visible:border-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";

/**
 * Shown in place of the generic error banner when signIn() reports
 * `needsVerification` — the account and password were both correct, but
 * Supabase refused because the address was never confirmed. Reuses the
 * exact resend pipeline already built for signup (src/app/signup/actions.ts)
 * rather than duplicating it: same rate limiting, same branded email, same
 * "/onboarding/finish" destination — appropriate here too, since an account
 * that can hit `email_not_confirmed` on sign-in can only be mid-signup (see
 * LoginForm's own module comment below for why).
 */
function UnverifiedEmailNotice({ email }: { email: string }) {
  const [resendState, resendAction, resendPending] = useActionState(resendConfirmationEmail, initialResendState);
  const [cooldown, setCooldown] = useState(0);

  // Starting the cooldown the moment a resend succeeds is state derived
  // from a previous render, not a synchronization with an external system —
  // so it belongs in the render body (React's documented "adjusting state
  // when a prop changes" pattern — a plain state pair, never a ref, since
  // refs can't be read or written during render). Comparing against the
  // last-seen `resendState` catches exactly one transition per actual
  // submission, since useActionState only returns a new object when the
  // action resolves.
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
    <div className="flex flex-col gap-2 border-[1.5px] border-ink bg-sand px-3.5 py-3" role="status">
      <p className="text-[12.5px] font-semibold text-ink">Your email hasn&apos;t been verified yet.</p>
      <p className="text-[11.5px] leading-relaxed text-mute">
        Check <span className="font-semibold text-ink">{email}</span> for a confirmation link, or send it again
        below.
      </p>
      <form action={resendAction} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <input type="hidden" name="email" value={email} />
        <button
          type="submit"
          disabled={!canResend}
          className="flex items-center justify-center text-[11px] font-bold uppercase tracking-[0.12em] text-ink underline decoration-mute3 underline-offset-2 transition hover:text-accent hover:decoration-accent disabled:pointer-events-none disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          <ButtonLabel icon={RefreshIcon} pending={resendPending}>
            {resendPending ? "Sending…" : cooldown > 0 ? `Resend again in ${cooldown}s` : "Resend verification email"}
          </ButtonLabel>
        </button>
        {resendState.resent ? (
          <span className="text-[11px] font-medium text-mute">Sent — check your inbox and spam folder.</span>
        ) : null}
      </form>
      {resendState.error ? <p className="text-[11px] font-medium text-accent">{resendState.error}</p> : null}
    </div>
  );
}

/**
 * The sign-in screen. `email_not_confirmed` (the one Supabase error this
 * form treats specially, see UnverifiedEmailNotice above) can only happen
 * for an account created through /signup that hasn't clicked its
 * confirmation link yet — completing onboarding, and every other way an
 * account gets created (staff invite accept, owner-provisioned username
 * login), already requires a confirmed/pre-confirmed session first. So this
 * form never needs to reason about a *different* kind of "restricted"
 * account here: the only other login-time restriction this app has
 * (a subscription/billing hold) is enforced after a session exists, inside
 * the dashboard itself, not at sign-in.
 */
export function LoginForm({
  authErrorMessage,
  sessionExpired = false,
  returnTo,
}: {
  authErrorMessage: string | null;
  sessionExpired?: boolean;
  returnTo?: string;
}) {
  const [state, formAction, pending] = useActionState(signIn, initialState);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [whatsAppMode, setWhatsAppMode] = useState(false);

  const handleCapsLock = (event: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(event.getModifierState?.("CapsLock") ?? false);
  };

  return (
    <div
      className="flex min-h-[100dvh] items-center justify-center px-4 py-8 sm:px-6 sm:py-10"
      style={{
        paddingTop: "max(2rem, env(safe-area-inset-top))",
        paddingBottom: "max(2rem, env(safe-area-inset-bottom))",
      }}
    >
      <div className="flex w-full max-w-[420px] flex-col overflow-hidden border-[1.5px] border-ink bg-paper sm:max-w-[500px] md:max-w-[520px]">
        <div className="flex flex-col gap-3 bg-ink px-6 py-7 text-paper sm:px-7">
          <BrandLockup />
          <h1 className="font-display text-[26px] leading-[1.05] tracking-[-0.03em] sm:text-[30px]">
            Run your floor.
          </h1>
          <p className="max-w-[300px] text-[12.5px] leading-relaxed text-mute3">
            <strong>Everything behind a successful gym, in one place.</strong>
          </p>
        </div>

        {whatsAppMode ? (
          <WhatsAppLoginPanel onUseEmail={() => setWhatsAppMode(false)} returnTo={returnTo} />
        ) : <form
          action={formAction}
          aria-busy={pending}
          className="flex flex-col gap-4 p-6 sm:p-7"
          autoComplete="on"
        >
          <input type="hidden" name="returnTo" value={returnTo ?? "/dashboard"} />
          {authErrorMessage ? (
            <p
              role="alert"
              className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent"
            >
              {authErrorMessage}
            </p>
          ) : sessionExpired ? (
            // Not styled as an error (no accent/red) — this is an expected,
            // routine condition (the session timed out, or was signed out
            // from another device), not something to alarm someone with.
            <p role="status" className="border-[1.5px] border-ink bg-sand px-3 py-2 text-[12px] font-medium text-ink">
              Your session ended, so you were signed out. Sign in again to pick up where you left off — nothing
              you were working on was lost.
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
              placeholder="Enter your email or username"
              // Keyed on the returned value so React re-mounts the input
              // with it after a failed attempt (audit L-7). Without this a
              // wrong password cleared the email too, so every retry meant
              // typing both again — on the screen where people are already
              // unsure which of the two they got wrong.
              key={state.email ?? ""}
              defaultValue={state.email ?? ""}
              required
              disabled={pending}
              aria-invalid={Boolean(state.error)}
              className={FIELD_CLASS}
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
                className="-my-1 -mr-1 inline-block rounded-none px-1 py-1 text-[10px] normal-case tracking-normal text-mute transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink"
              >
                Forgot password?
              </Link>
            </span>
            <PasswordField
              name="password"
              label="Password"
              autoComplete="current-password"
              placeholder="••••••••"
              required
              disabled={pending}
              aria-invalid={Boolean(state.error)}
              onKeyDown={handleCapsLock}
              onKeyUp={handleCapsLock}
              onBlur={() => setCapsLockOn(false)}
              className={FIELD_CLASS}
              toggleClassName="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center text-mute transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            />
            {capsLockOn ? (
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-accent" role="status">
                <WarningIcon size={13} aria-hidden />
                Caps Lock is on
              </span>
            ) : null}
          </label>

          {state.needsVerification && state.email ? (
            <UnverifiedEmailNotice email={state.email} />
          ) : state.error ? (
            <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {state.error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={pending}
            className="mt-1 flex w-full items-center justify-center bg-ink py-4 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ButtonLabel icon={SignInIcon} pending={pending}>
              {pending ? "Signing in…" : "Sign in"}
            </ButtonLabel>
          </button>

          <div className="flex items-center gap-3" aria-hidden>
            <span className="h-px flex-1 bg-line" />
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">or</span>
            <span className="h-px flex-1 bg-line" />
          </div>

          <button
            type="button"
            onClick={() => setWhatsAppMode(true)}
            className="flex w-full items-center justify-center border-[1.5px] border-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-sand active:scale-[0.98]"
          >
            <ButtonLabel icon={WhatsAppIcon}>Continue with WhatsApp</ButtonLabel>
          </button>

          <p className="text-center text-[11px] font-medium text-mute">
            New gym?{" "}
            <Link
              href="/signup"
              className="font-semibold text-ink underline decoration-mute3 underline-offset-2 transition-colors hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              Create an account
            </Link>
          </p>

          <p className="text-center text-[10.5px] font-medium text-mute3">
            Need help?{" "}
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-mute underline decoration-mute3 underline-offset-2 transition-colors hover:text-ink hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              Contact support
            </a>
          </p>
        </form>}
      </div>
    </div>
  );
}
