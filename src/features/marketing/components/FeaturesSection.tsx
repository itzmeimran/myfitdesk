"use client";

import { useState } from "react";
import { FEATURES } from "../content";
import { useInterval } from "../hooks";
import { Reveal } from "./Reveal";
import { Eyebrow, Section, SectionTitle } from "./primitives";

const pad = (n: number) => String(n).padStart(2, "0");

/** Left: a sticky card showing the active feature. Right: the eight features; hovering one pins it. */
export function FeaturesSection() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  useInterval(() => setIndex((i) => (i + 1) % FEATURES.length), 3200, !paused);

  const { card } = FEATURES[index];

  return (
    <Section id="features" labelledBy="feat-h" innerClassName="flex flex-wrap items-start gap-x-[clamp(40px,6vw,88px)] gap-y-10">
      <Reveal className="flex max-w-[400px] flex-[1_1_280px] flex-col gap-4 lg:sticky lg:top-[100px]">
        <Eyebrow>Features</Eyebrow>
        <SectionTitle id="feat-h" className="!text-[clamp(30px,3.6vw,42px)] !leading-[1.05]">
          Everything the front desk touches.
        </SectionTitle>
        <p className="text-[15px] leading-relaxed text-mute text-pretty">
          One system for members, money and the door. No add-ons, no spreadsheets on the side.
        </p>

        <div
          key={index}
          aria-live="polite"
          className="mt-3 flex animate-[lp-swap_.5s_cubic-bezier(.2,.7,.2,1)_both] flex-col border-[1.5px] border-ink bg-white"
        >
          <div className="relative flex items-center gap-2.5 border-b border-line px-4 py-3">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em]">{card.head}</span>
            <span className="ml-auto text-xs tabular-nums text-mute2">{pad(index + 1)} / {pad(FEATURES.length)}</span>
            <span
              className="absolute bottom-[-1px] left-0 h-[1.5px] bg-accent"
              style={paused ? { width: "100%" } : { animation: "lp-progress 3.2s linear both" }}
            />
          </div>
          {card.rows.map(([label, value], i) => (
            <div
              key={label}
              style={{ animationDelay: `${0.12 + i * 0.08}s` }}
              className="flex animate-[lp-bump_.45s_ease-out_both] justify-between gap-4 border-b border-wash px-4 py-2.5 text-[13.5px]"
            >
              <span className="text-mute2">{label}</span>
              <span className="text-right font-bold">{value}</span>
            </div>
          ))}
          <div className="flex animate-[lp-bump_.45s_ease-out_.4s_both] items-center gap-2 px-4 py-2.5 text-[12.5px] text-ok">
            <span className="h-1.5 w-1.5 rounded-full bg-ok" />
            {card.foot}
          </div>
        </div>
      </Reveal>

      <div
        onMouseLeave={() => setPaused(false)}
        className="grid flex-[2_1_520px] grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-x-[clamp(28px,4vw,56px)]"
      >
        {FEATURES.map((feature, i) => {
          const active = i === index;
          return (
            <Reveal key={feature.title} delay={(i % 2) * 90}>
              <article
                onMouseEnter={() => { setIndex(i); setPaused(true); }}
                onClick={() => { setIndex(i); setPaused(true); }}
                className="relative flex cursor-default flex-col gap-2.5 border-t border-line pt-[22px] pb-[30px]"
              >
                <span
                  aria-hidden
                  className="absolute top-[-1px] left-0 h-[1.5px] bg-ink transition-[width] duration-[600ms] ease-[cubic-bezier(.4,0,.2,1)]"
                  style={{ width: active ? "100%" : "0%" }}
                />
                <div className="flex items-baseline gap-3">
                  <span className={`text-xs tabular-nums transition-colors ${active ? "font-bold text-accent" : "font-medium text-mute3"}`}>
                    {pad(i + 1)}
                  </span>
                  <h3 className="text-[16.5px] font-bold tracking-[-0.005em]">{feature.title}</h3>
                </div>
                <p className="pl-[30px] text-sm leading-relaxed text-mute text-pretty">{feature.body}</p>
              </article>
            </Reveal>
          );
        })}
      </div>
    </Section>
  );
}
