"use client";

import { useState } from "react";
import { BiometricIcon, CardTapIcon, FaceScanIcon, type IconType } from "@/core/ui/icons";
import { ENROL_METHODS } from "../content";
import { useInterval } from "../hooks";
import { Reveal } from "./Reveal";
import { Eyebrow, Section, SectionTitle } from "./primitives";

const METHOD_ICON: Record<(typeof ENROL_METHODS)[number]["id"], IconType> = {
  face: FaceScanIcon,
  finger: BiometricIcon,
  card: CardTapIcon,
};

const STATE = {
  done: { text: "Completed", color: "text-ok-on-ink", ring: "border-ok-on-ink" },
  active: { text: "Capturing…", color: "text-hi", ring: "border-hi" },
  pending: { text: "Pending", color: "text-mute3", ring: "border-ink-rule" },
} as const;

/** Enrolment: each capture method moves from pending to capturing to completed, then the cycle restarts. */
export function DevicesSection() {
  const [tick, setTick] = useState(0);
  useInterval(() => setTick((n) => n + 1), 3400);
  // 0-2: that method is capturing and the ones before it are done; 3: all completed.
  const step = Math.floor(tick / 2) % (ENROL_METHODS.length + 1);

  return (
    <Section dark id="devices" labelledBy="dev-h" innerClassName="grid grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] items-start gap-[clamp(40px,6vw,72px)]">
      <div className="flex flex-col gap-[18px]">
        <Reveal>
          <Eyebrow onDark>Device enrolment</Eyebrow>
        </Reveal>
        <SectionTitle id="dev-h">Add a member. Enrol them on the spot.</SectionTitle>
        <p className="max-w-[460px] text-[15.5px] leading-relaxed text-on-ink-mute text-pretty">
          Pick face, fingerprint or RFID card while adding a member. MyFitDesk walks staff through each capture with live
          device status, or runs it in the background while they keep working.
        </p>
      </div>

      <Reveal delay={120} className="flex flex-col border-t border-ink-rule">
        {ENROL_METHODS.map((method, j) => {
          const state = STATE[j < step ? "done" : j === step ? "active" : "pending"];
          const Icon = METHOD_ICON[method.id];
          const active = j === step;
          return (
            <div key={method.id} className="flex items-center gap-4 border-b border-ink-rule py-5">
              <span className={`relative flex h-11 w-11 flex-none items-center justify-center overflow-hidden border-[1.5px] transition-colors duration-[400ms] ${state.ring}`}>
                {active ? (
                  <span
                    aria-hidden
                    className="absolute right-1 left-1 h-[1.5px] animate-[lp-scan_.9s_ease-in-out_infinite_alternate] bg-hi shadow-[0_0_8px_var(--hi)]"
                  />
                ) : null}
                <Icon size={20} aria-hidden />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <span className="text-base font-bold">{method.label}</span>
                <span className="text-[13.5px] text-on-ink-mute">{method.sub}</span>
              </div>
              <span className={`text-xs font-bold transition-colors duration-[400ms] ${state.color} ${active ? "animate-[lp-pulse_1.4s_ease-in-out_infinite]" : ""}`}>
                {state.text}
              </span>
            </div>
          );
        })}
        <span className="pt-[18px] text-[13px] leading-relaxed text-mute3 text-pretty">
          Skip a method now and enrol it later from the member profile.
        </span>
      </Reveal>
    </Section>
  );
}
