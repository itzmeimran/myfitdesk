import { ConfirmIcon } from "@/core/ui/icons";

export type OnboardingStep = 1 | 2 | 3 | 4;

const STEPS: { step: OnboardingStep; label: string }[] = [
  { step: 1, label: "Account" },
  { step: 2, label: "Gym Setup" },
  { step: 3, label: "Package" },
  { step: 4, label: "Done" },
];

/**
 * The "Account → Gym Setup → Package → Done" indicator shown above every
 * onboarding screen. `current` stays 1 through both the create-account form
 * and the verify-email screen (they're the same step from the owner's point
 * of view — see the signup page) rather than adding a step nothing else
 * needs.
 *
 * Two renderings, not one hidden behind breakpoints: the desktop row needs
 * real horizontal space for four labelled circles and connecting lines,
 * which doesn't fit a phone without wrapping or shrinking illegibly. The
 * compact mobile version is a single "Step 2 of 4 — Gym Setup" line over a
 * thin fill bar — same information, no overflow risk.
 */
export function OnboardingProgress({ current }: { current: OnboardingStep }) {
  const currentLabel = STEPS.find((s) => s.step === current)?.label ?? "";

  return (
    <div className="w-full">
      {/* Desktop / tablet: horizontal step row */}
      <ol className="hidden items-center sm:flex">
        {STEPS.map(({ step, label }, index) => {
          const done = step < current;
          const active = step === current;
          return (
            <li key={step} className="flex flex-1 items-center last:flex-none">
              <div className="flex flex-col items-center gap-1.5">
                <span
                  className={`flex h-6 w-6 flex-shrink-0 items-center justify-center border-[1.5px] text-[10.5px] font-bold ${
                    done
                      ? "border-ink bg-ink text-hi"
                      : active
                        ? "border-accent bg-paper text-accent"
                        : "border-line bg-paper text-mute3"
                  }`}
                  aria-hidden
                >
                  {done ? <ConfirmIcon size={13} /> : step}
                </span>
                <span
                  className={`whitespace-nowrap text-[9.5px] font-bold uppercase tracking-[0.1em] ${
                    active ? "text-ink" : done ? "text-mute" : "text-mute3"
                  }`}
                >
                  {label}
                </span>
              </div>
              {index < STEPS.length - 1 ? (
                <span
                  className={`mx-2 h-[1.5px] flex-1 ${step < current ? "bg-ink" : "bg-line"}`}
                  aria-hidden
                />
              ) : null}
            </li>
          );
        })}
      </ol>

      {/* Mobile: compact label + fill bar */}
      <div className="flex flex-col gap-1.5 sm:hidden" role="progressbar" aria-valuemin={1} aria-valuemax={4} aria-valuenow={current}>
        <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute">
          Step {current} of {STEPS.length} — {currentLabel}
        </span>
        <div className="flex h-1 w-full gap-1">
          {STEPS.map(({ step }) => (
            <span
              key={step}
              className={`h-full flex-1 ${step <= current ? "bg-accent" : "bg-line"}`}
              aria-hidden
            />
          ))}
        </div>
      </div>
    </div>
  );
}
