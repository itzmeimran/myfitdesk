import { ConfirmIcon, FailedIcon, SpinnerIcon } from "@/core/ui/icons";

export type StepperStep = {
  key: string;
  label: string;
  status: "complete" | "current" | "upcoming" | "failed";
  note?: string;
};

const MARKER: Record<StepperStep["status"], string> = {
  complete: "border-ink bg-ink text-paper",
  current: "border-accent bg-paper text-accent",
  upcoming: "border-line bg-paper text-mute3",
  failed: "border-accent bg-accent text-paper",
};

/**
 * A vertical progress stepper driven entirely by its `steps` (no internal
 * state, no percentages). Vertical at every width: long step labels and
 * notes wrap cleanly on a phone instead of squeezing into a horizontal rail.
 */
export function Stepper({ steps, label }: { steps: StepperStep[]; label: string }) {
  return (
    <ol aria-label={label} className="flex flex-col">
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        return (
          <li
            key={step.key}
            aria-current={step.status === "current" ? "step" : undefined}
            className="relative flex gap-3 pb-4 last:pb-0"
          >
            {!last ? (
              <span
                aria-hidden
                className={`absolute left-[13px] top-7 h-[calc(100%-28px)] w-[1.5px] ${step.status === "complete" ? "bg-ink" : "bg-line"}`}
              />
            ) : null}
            <span
              aria-hidden
              className={`relative z-10 flex h-7 w-7 flex-shrink-0 items-center justify-center border-[1.5px] text-[11px] font-bold ${MARKER[step.status]}`}
            >
              {step.status === "complete" ? (
                <ConfirmIcon size={14} />
              ) : step.status === "failed" ? (
                <FailedIcon size={14} />
              ) : step.status === "current" ? (
                <SpinnerIcon size={14} className="motion-safe:animate-spin" />
              ) : (
                index + 1
              )}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5 pt-1">
              <span className={`text-[13px] font-bold ${step.status === "upcoming" ? "text-mute" : "text-ink"}`}>
                {step.label}
                <span className="sr-only">
                  {" "}
                  — {step.status === "complete" ? "done" : step.status === "current" ? "in progress" : step.status === "failed" ? "needs attention" : "not started"}
                </span>
              </span>
              {step.note ? (
                <span className={`text-[11.5px] leading-relaxed ${step.status === "failed" ? "text-accent" : "text-mute"}`}>{step.note}</span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
