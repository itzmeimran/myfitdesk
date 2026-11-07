import type { ReactNode } from "react";
import { BrandLockup } from "@/core/brand/BrandLockup";
import type { OnboardingStep } from "./OnboardingProgress";

const STEPS: { step: OnboardingStep; label: string; sub: string }[] = [
  { step: 1, label: "Account", sub: "Your login details" },
  { step: 2, label: "Gym setup", sub: "Name, logo and location" },
  { step: 3, label: "Package", sub: "Pick a plan" },
  { step: 4, label: "Done", sub: "Start adding members" },
];

/**
 * The "Quiet" onboarding frame: a dark step rail beside the card from `lg`
 * up, and a brand row with a thin four-segment progress bar above it below
 * that. Presentation only — each screen keeps its own data and actions.
 * `current` stays 1 through both create-account and verify-email.
 */
export function OnboardingShell({
  current,
  children,
  width = "md",
}: {
  current: OnboardingStep;
  children: ReactNode;
  width?: "md" | "lg";
}) {
  const label = STEPS.find((s) => s.step === current)?.label ?? "";
  const maxW = width === "lg" ? "lg:max-w-[640px]" : "lg:max-w-[600px]";

  return (
    <div className="flex min-h-[100dvh] bg-paper text-ink">
      <aside className="fixed inset-y-0 left-0 z-10 hidden w-[clamp(320px,32vw,420px)] flex-col gap-14 overflow-hidden bg-ink px-[clamp(28px,3vw,48px)] py-10 text-paper lg:flex">
        <BrandLockup />
        <div>
          <p className="text-[30px] font-semibold leading-[1.15] tracking-[-0.02em]">
            Get your gym running in four steps.
          </p>
          <p className="mt-3 text-[15px] leading-relaxed text-on-ink-mute">Most owners finish in under five minutes.</p>
        </div>
        <ol aria-label="Onboarding progress" className="flex flex-col">
          {STEPS.map(({ step, label: l, sub }, i) => {
            const done = step < current;
            const active = step === current;
            return (
              <li key={step} className="flex gap-4" aria-current={active ? "step" : undefined}>
                <div className="flex flex-col items-center">
                  <span
                    aria-hidden
                    className={`flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center border-[1.5px] text-[13px] font-semibold ${
                      done
                        ? "border-accent bg-accent text-white"
                        : active
                          ? "border-accent bg-ink text-paper"
                          : "border-inkline bg-ink text-mute2"
                    }`}
                  >
                    {done ? "✓" : step}
                  </span>
                  {i < STEPS.length - 1 ? (
                    <span aria-hidden className={`min-h-7 w-[1.5px] flex-1 ${done ? "bg-accent" : "bg-inkline"}`} />
                  ) : null}
                </div>
                <div className="pb-6 pt-1">
                  <p className={`text-[15px] font-semibold ${active || done ? "text-paper" : "text-mute2"}`}>{l}</p>
                  <p className="mt-[3px] text-[13px] text-mute2">{sub}</p>
                </div>
              </li>
            );
          })}
        </ol>
        <p className="mt-auto text-[13px] leading-normal text-mute2">
          Need help?{" "}
          <a href="mailto:support@myfitdesk.app" className="text-paper underline underline-offset-[3px]">
            support@myfitdesk.app
          </a>
        </p>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col lg:ml-[clamp(320px,32vw,420px)] items-center gap-5 pt-4 sm:gap-7 sm:px-8 sm:pb-14 sm:pt-8 lg:justify-center lg:px-[clamp(32px,5vw,80px)] lg:py-14">
        <div className="flex w-full max-w-[640px] flex-col gap-5 px-5 sm:px-0 lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <BrandLockup surface="light" />
            <span className="text-[13px] text-mute2">Step {current} of 4</span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={4}
            aria-valuenow={current}
            aria-label={`Step ${current} of 4, ${label}`}
            className="flex flex-col gap-2.5"
          >
            <div className="grid grid-cols-4 gap-1">
              {STEPS.map(({ step }) => (
                <span key={step} className={`h-[3px] ${step <= current ? "bg-accent" : "bg-line"}`} aria-hidden />
              ))}
            </div>
            <span className="text-[12px] font-semibold uppercase tracking-[0.1em] text-accent">
              Step {current} · {label}
            </span>
          </div>
        </div>

        <div
          className={`w-full ${maxW} sm:max-w-[640px] sm:border sm:border-line sm:bg-[#fffdf9] sm:p-9 lg:p-10 px-5 pt-1`}
        >
          {children}
        </div>
      </main>
    </div>
  );
}

/** Heading block shared by every onboarding card. */
export function OnboardingHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold leading-[1.15] tracking-[-0.02em] sm:text-[28px]">{title}</h1>
      {children ? <p className="mt-1.5 text-[15px] leading-normal text-mute [overflow-wrap:anywhere]">{children}</p> : null}
    </div>
  );
}

export const onboardingLabel = "text-sm font-medium text-ink";
export const onboardingInput =
  "h-12 w-full border border-[#d9cfc3] bg-white px-3.5 text-base text-ink outline-none placeholder:text-[#a89c90]";
