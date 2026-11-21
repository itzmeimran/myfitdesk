"use client";

import { useState } from "react";
import { ConfirmIcon, RefreshIcon } from "@/core/ui/icons";
import { ACCESS_POINTS, LIFECYCLE } from "../content";
import { useInterval } from "../hooks";
import { Reveal } from "./Reveal";
import { Section, SectionIntro } from "./primitives";

const STATUS_BORDER = { ink: "border-ink text-ink", accent: "border-accent text-accent", ok: "border-ok text-ok" } as const;

/** Biometric access copy on the left; on the right a member's journey that advances on its own. */
export function AccessSection() {
  return (
    <Section id="access" labelledBy="acc-h" innerClassName="grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] items-start gap-[clamp(40px,6vw,80px)]">
      <div className="flex flex-col gap-10">
        <Reveal>
          <SectionIntro
            eyebrow="Biometric access & attendance"
            titleId="acc-h"
            title="One scan opens the door and marks attendance."
            lead="Connect face, fingerprint or RFID devices to your entrance. MyFitDesk checks the member's plan in real time and lets in only those who should be there."
            leadClassName="max-w-none"
          />
        </Reveal>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-x-7 border-t-[1.5px] border-ink">
          {ACCESS_POINTS.map((point, i) => (
            <Reveal key={point.title} delay={(i % 2) * 90} className="flex flex-col gap-2 border-b border-line pt-[22px] pb-6">
              <span className="text-xs font-bold tracking-[0.08em] text-accent">{point.tag}</span>
              <h3 className="text-[17px] font-bold">{point.title}</h3>
              <p className="text-sm leading-relaxed text-mute text-pretty">{point.body}</p>
            </Reveal>
          ))}
        </div>
      </div>
      <Lifecycle />
    </Section>
  );
}

function Lifecycle() {
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  useInterval(() => setStep((s) => (s + 1) % LIFECYCLE.length), 2400, !paused);
  const status = LIFECYCLE[step];

  return (
    <Reveal delay={120}>
      <div
        aria-label="Member life cycle"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        // No hover on a touchscreen: a touch pauses the auto-advance.
        onTouchStart={() => setPaused(true)}
        className="flex flex-col"
      >
        <div className="mb-[22px] flex items-center gap-3 border-b-[1.5px] border-ink pb-[18px]">
          <span className="flex h-10 w-10 flex-none items-center justify-center bg-ink text-[13px] font-bold text-hi">EC</span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[15px] font-bold">Emily Carter</span>
            <span className="text-[12.5px] text-mute2">Gold · 6 months · Step {step + 1} of {LIFECYCLE.length}</span>
          </div>
          <span
            key={step}
            className={`flex-none animate-[lp-bump_.4s_ease-out_both] border-[1.5px] px-2.5 py-[5px] text-[11.5px] font-bold uppercase tracking-[0.08em] ${STATUS_BORDER[status.tone]}`}
          >
            {status.status}
          </span>
        </div>

        <ol className="flex flex-col">
          {LIFECYCLE.map((item, i) => {
            const done = i < step;
            const active = i === step;
            return (
              <li key={item.label}>
                <button
                  type="button"
                  onClick={() => setStep(i)}
                  aria-current={active ? "step" : undefined}
                  className="grid w-full cursor-pointer grid-cols-[28px_minmax(0,1fr)] gap-x-4 text-left"
                >
                  <span className="flex flex-col items-center">
                    <span
                      className={`relative flex h-7 w-7 flex-none items-center justify-center border-[1.5px] text-[11.5px] font-bold transition-[background-color,color,border-color] duration-[400ms] ${
                        done ? "border-ink bg-ink text-hi" : active ? "border-ink bg-accent text-white" : "border-track bg-paper text-mute3"
                      }`}
                    >
                      {done ? <ConfirmIcon size={14} aria-hidden /> : i + 1}
                      {active ? (
                        <span aria-hidden className="absolute -inset-1.5 animate-[lp-ring_1.6s_ease-out_infinite] border-[1.5px] border-accent" />
                      ) : null}
                    </span>
                    {i < LIFECYCLE.length - 1 ? (
                      <span aria-hidden className="relative min-h-4 w-[1.5px] flex-1 overflow-hidden bg-line">
                        <span
                          className="absolute top-0 left-0 w-full bg-ink transition-[height] duration-700 ease-[cubic-bezier(.4,0,.2,1)]"
                          style={{ height: done ? "100%" : "0%" }}
                        />
                      </span>
                    ) : null}
                  </span>
                  <span className="flex flex-col gap-[3px] pt-[3px] pb-5">
                    <span className={`text-[15.5px] font-bold transition-colors duration-[400ms] ${active || done ? "text-ink" : "text-mute2"}`}>
                      {item.label}
                    </span>
                    <span className="text-[13.5px] leading-normal text-mute text-pretty">{item.body}</span>
                    {active ? (
                      <span className="mt-[7px] flex animate-[lp-swap_.45s_cubic-bezier(.2,.7,.2,1)_both] items-center gap-2 self-start bg-ink px-2.5 py-1.5 text-[12.5px] text-paper">
                        <span className="h-1.5 w-1.5 flex-none animate-[lp-pulse_1.4s_ease-in-out_infinite] rounded-full bg-hi" />
                        {item.live}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="flex items-start gap-2.5 border-t border-line pt-4 text-[13px] leading-relaxed text-mute2">
          <RefreshIcon size={16} className="mt-0.5 flex-none" aria-hidden />
          <span className="text-pretty">
            Renewal restarts the cycle. If a plan lapses, the door stays locked and an expiry notice can go out on WhatsApp when automation is enabled.
          </span>
        </div>
      </div>
    </Reveal>
  );
}
