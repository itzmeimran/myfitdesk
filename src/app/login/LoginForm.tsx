"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useActionState, useState } from "react";
import { signIn, type SignInState } from "@/features/auth/actions";
import { LEGAL_CONTACT_EMAIL } from "@/app/(legal)/LegalPage";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { Button } from "@/components/Button";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";
import { SegmentedControl } from "@/components/SegmentedControl";
import { DoorScanner } from "@/features/marketing/components/DoorScanner";
import { EmailIcon, SignInIcon, WarningIcon } from "@/core/ui/icons";

// Email/password is the default path. Keep the OTP input, country selector,
// phone formatting and router code out of that initial client bundle; it is
// fetched only if someone actually switches to WhatsApp login.
const WhatsAppLoginPanel = dynamic(
  () => import("./WhatsAppLoginPanel").then((module) => module.WhatsAppLoginPanel),
  {
    loading: () => (
      <div className="flex min-h-40 items-center justify-center text-[13px] text-mute" role="status">
        Loading WhatsApp login…
      </div>
    ),
  },
);

const initialState: SignInState = { error: null };

// Deliberately no `outline-none` here: Tailwind v4's `outline` utilities all
// read one shared `--tw-outline-style` custom property, so pairing an
// unconditional `outline-none` with `focus-visible:outline-*` zeroes that
// variable permanently and silently kills the focus-visible ring — caught
// by testing the compiled CSS/computed style directly, not by eye. Modern
// browsers already withhold the outline on a plain mouse-focus natively
// (that's what `:focus-visible` exists for), so nothing needs to suppress
// it here.
const FIELD_CLASS =
  "min-h-[50px] w-full border-[1.5px] border-ink bg-white px-3.5 py-3 text-[15px] text-ink transition-colors placeholder:text-mute3 focus-visible:border-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";

/**
 * Shown in place of the generic error banner when signIn() reports
 * `needsVerification`: the password was right but the email was never
 * verified. Sends the owner to the signup code screen for that address.
 */
function UnverifiedEmailNotice({ email }: { email: string }) {
  return (
    <div className="flex flex-col gap-2 border-[1.5px] border-ink bg-sand px-3.5 py-3" role="status">
      <p className="text-[12.5px] font-semibold text-ink">Your email hasn&apos;t been verified yet.</p>
      <p className="text-[11.5px] leading-relaxed text-mute">
        Verify <span className="font-semibold text-ink">{email}</span> with a 6-digit code to finish setting up.
      </p>
      <Button href={`/signup?verify=${encodeURIComponent(email)}`} variant="text" size="sm" icon={EmailIcon} className="self-start">
        Verify email with a code
      </Button>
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
    <div className="grid min-h-[100dvh] bg-paper lg:grid-cols-2">
      <section
        aria-labelledby="login-h"
        className="flex flex-col"
        style={{
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        <div className="flex min-h-[68px] items-center border-b-[1.5px] border-ink px-[clamp(18px,4vw,40px)]">
          <Link href="/" aria-label="MyFitDesk home" className="text-ink">
            <BrandLockup surface="light" />
          </Link>
        </div>

        <div className="flex flex-1 items-center justify-center px-[clamp(18px,4vw,40px)] py-[clamp(32px,6vw,72px)]">
          <div className="flex w-full max-w-[400px] flex-col gap-7">
            <div className="flex flex-col gap-2.5">
              <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-accent">Staff login</span>
              <h1
                id="login-h"
                className="font-display text-[clamp(32px,4vw,42px)] leading-[1.02] tracking-[-0.03em]"
              >
                Welcome back.
              </h1>
              <p className="text-[15px] leading-relaxed text-mute">Log in to manage your gym.</p>
            </div>

            <SegmentedControl
              aria-label="Login method"
              value={whatsAppMode ? "whatsapp" : "email"}
              onChange={(next) => setWhatsAppMode(next === "whatsapp")}
              options={[
                { value: "email", label: "Email" },
                { value: "whatsapp", label: "WhatsApp OTP" },
              ]}
              className="sm:w-full!"
            />

            {whatsAppMode ? (
              <WhatsAppLoginPanel onUseEmail={() => setWhatsAppMode(false)} returnTo={returnTo} />
            ) : (
              <form action={formAction} aria-busy={pending} className="flex flex-col gap-[18px]" autoComplete="on">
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

                <label className="flex flex-col gap-[7px]">
                  <span className="text-[13px] font-bold text-ink">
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

                <label className="flex flex-col gap-[7px]">
                  <span className="flex items-center justify-between text-[13px] font-bold text-ink">
                    <span>
                      Password
                      <RequiredMark />
                    </span>
                    <Link
                      href="/forgot-password"
                      className="-my-1 -mr-1 inline-block rounded-none px-1 py-1 text-[12px] font-medium text-accent transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink"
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

                <Button type="submit" variant="ink" size="lg" fullWidth icon={SignInIcon} pending={pending} pendingLabel="Signing in…">
                  Sign in
                </Button>
              </form>
            )}

            <div className="flex flex-col gap-2 border-t border-line pt-5">
              <p className="text-[13.5px] text-mute">
                New gym?{" "}
                <Link
                  href="/signup"
                  className="font-bold text-accent transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  Create an account
                </Link>
              </p>
              <p className="text-[12.5px] text-mute2">
                Need help?{" "}
                <a
                  href={`mailto:${LEGAL_CONTACT_EMAIL}`}
                  className="text-mute underline decoration-mute3 underline-offset-2 transition-colors hover:text-ink hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  Contact support
                </a>
              </p>
            </div>
          </div>
        </div>
      </section>

      <aside
        aria-hidden
        className="hidden flex-col justify-between gap-10 bg-ink px-[clamp(24px,5vw,64px)] py-[clamp(40px,6vw,72px)] text-paper lg:flex"
      >
        <div className="flex flex-col gap-7">
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
            <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-hi">
              <span className="h-[7px] w-[7px] animate-[lp-pulse_1.8s_ease-in-out_infinite] rounded-full bg-ok-on-ink" />
              Live · Main entrance
            </span>
            <span className="ml-auto text-xs text-mute3">eSSL AIFace Orcus</span>
          </div>
          <DoorScanner />
        </div>
        <p className="font-display text-[clamp(18px,2.2vw,30px)] leading-[1.15] tracking-[-0.01em] text-[#e0663b]">
          Doors open. Attendance marked.
        </p>
      </aside>
    </div>
  );
}
