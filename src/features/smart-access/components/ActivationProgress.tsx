"use client";

import { useState } from "react";
import { Button } from "@/components/Button";
import { ChevronIcon, ConfirmIcon, EmailIcon, FailedIcon } from "@/core/ui/icons";
import type { ActivationStep } from "../activation";

/** "2 Oct, 10:14" in the gym's IST clock, whatever the viewer's own zone. */
function stamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")} ${get("month").slice(0, 3)}, ${get("hour")}:${get("minute")}`;
}

const SEGMENT: Record<ActivationStep["status"], string> = {
  complete: "bg-ink",
  current: "bg-accent",
  failed: "bg-accent",
  upcoming: "bg-line",
};

/**
 * The activation tracker: a count, the step that matters now, a segmented bar,
 * and one row per step. Only the current or failed step is expanded, with its
 * plain-language explanation; finished steps are one line with their time.
 * Driven entirely by `steps` from `deriveActivation`.
 */
export function ActivationProgress({ steps, supportEmail }: { steps: ActivationStep[]; supportEmail: string }) {
  const [open, setOpen] = useState(true);
  const done = steps.filter((s) => s.status === "complete").length;
  const focusIndex = steps.findIndex((s) => s.status === "current" || s.status === "failed");
  const focus = focusIndex === -1 ? null : steps[focusIndex];
  const allDone = done === steps.length;
  const headline = allDone ? "Smart Access activated" : (focus?.label ?? steps[0].label);
  const sub = allDone
    ? "Everything is set up"
    : focus?.status === "failed"
      ? "Needs attention"
      : focus
        ? `In progress${focus.eta ? ` · ${focus.eta}` : ""}`
        : "Not started";

  return (
    <div className="border-[1.5px] border-line">
      <div className="flex flex-col gap-4 p-4 sm:px-6 sm:py-5">
        <div className="flex items-start gap-3 sm:gap-4">
          <span className={`font-display text-[32px] leading-none tracking-[-0.02em] sm:text-[40px] ${focus?.status === "failed" ? "text-accent" : "text-accent"}`}>
            {done}/{steps.length}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[15px] font-bold leading-tight sm:text-[17px]">{headline}</span>
            <span className="text-[12px] text-mute sm:text-[13px]">{sub}</span>
          </div>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="activation-steps"
            className="flex min-h-[44px] flex-shrink-0 items-center gap-1.5 text-[12px] font-bold text-mute hover:text-ink sm:text-[13px]"
          >
            <span className="hidden sm:inline">{open ? "Hide steps" : "Show steps"}</span>
            <ChevronIcon size={16} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
            <span className="sr-only sm:hidden">{open ? "Hide steps" : "Show steps"}</span>
          </button>
        </div>
        <div className="flex gap-1.5" aria-hidden>
          {steps.map((s) => (
            <span key={s.key} className={`h-[5px] flex-1 ${SEGMENT[s.status]}`} />
          ))}
        </div>
      </div>

      {open ? (
        <ol id="activation-steps" aria-label="Smart Access activation steps" className="border-t-[1.5px] border-line">
          {steps.map((step, index) => {
            const expanded = step.status === "current" || step.status === "failed";
            const failed = step.status === "failed";
            return (
              <li
                key={step.key}
                aria-current={step.status === "current" ? "step" : undefined}
                className={`border-b border-line last:border-b-0 ${expanded ? "bg-paper" : ""}`}
              >
                <div className="flex items-start gap-3 px-4 py-3.5 sm:gap-4 sm:px-6 sm:py-4">
                  <span
                    aria-hidden
                    className={`mt-0.5 flex h-[26px] w-[26px] flex-shrink-0 items-center justify-center border-[1.5px] text-[11px] font-bold sm:h-7 sm:w-7 ${
                      step.status === "complete"
                        ? "border-ink bg-ink text-paper"
                        : failed
                          ? "border-accent bg-accent text-paper"
                          : step.status === "current"
                            ? "border-accent text-accent"
                            : "border-line text-mute3"
                    }`}
                  >
                    {step.status === "complete" ? <ConfirmIcon size={14} /> : failed ? <FailedIcon size={14} /> : index + 1}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <span className={`text-[14px] sm:text-[16px] ${step.status === "upcoming" ? "text-mute3" : "font-bold text-ink"} ${step.status === "complete" ? "!font-medium" : ""}`}>
                        {step.label}
                        <span className="sr-only">
                          {" "}
                          — {step.status === "complete" ? "done" : step.status === "current" ? "in progress" : failed ? "needs attention" : "not started"}
                        </span>
                      </span>
                      <span className={`text-[12px] sm:text-[13px] ${expanded ? "font-medium text-accent" : "text-mute"}`} aria-hidden={step.status === "upcoming"}>
                        {step.status === "complete" ? (step.at ? stamp(step.at) : "Done") : failed ? "Needs attention" : step.status === "current" ? "In progress" : "—"}
                      </span>
                    </div>
                    {step.status !== "complete" ? (
                      <p className={`text-[12.5px] leading-relaxed sm:text-[14px] ${step.status === "upcoming" ? "text-mute3" : "text-mute"}`}>{step.description}</p>
                    ) : (
                      <p className="text-[12px] leading-relaxed text-mute sm:text-[13px]">{step.description}</p>
                    )}
                    {step.note ? <p className="text-[12px] leading-relaxed text-accent">{step.note}</p> : null}
                    {expanded ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {step.eta ? <span className="bg-accent/10 px-3 py-2 text-[12px] font-bold text-accent">{step.eta}</span> : null}
                        <Button href={`mailto:${supportEmail}`} native variant="secondary" size="sm" icon={EmailIcon}>
                          Contact support
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
