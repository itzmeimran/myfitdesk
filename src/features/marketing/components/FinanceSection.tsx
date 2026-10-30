"use client";

import { useState } from "react";
import { EARNINGS, EXPENSES_TOTAL, REVENUE_SEGMENTS } from "../content";
import { easeOutCubic, inr, lakh, useElementWidth, useInView, useProgress } from "../hooks";
import { Reveal } from "./Reveal";
import { Eyebrow, Section, SectionTitle, StatRow } from "./primitives";

const TOTAL = EARNINGS.reduce((sum, v) => sum + v, 0);
const CIRCUMFERENCE = 2 * Math.PI * 64;

/** Month earnings line chart and revenue-split donut; both draw in when scrolled to, and respond to hover. */
export function FinanceSection() {
  const [sectionRef, seen] = useInView<HTMLDivElement>(0.25);
  const progress = useProgress(seen, 1700);
  const e = easeOutCubic(progress);
  const done = progress >= 1;
  const [hoverSeg, setHoverSeg] = useState<number | null>(null);

  const focus = hoverSeg;
  const sweep = e * CIRCUMFERENCE;
  const donut = REVENUE_SEGMENTS.map((segment, i) => {
    const length = segment.share * CIRCUMFERENCE;
    const start = REVENUE_SEGMENTS.slice(0, i).reduce((sum, prior) => sum + prior.share, 0) * CIRCUMFERENCE;
    const visible = Math.max(0, Math.min(length - 2, sweep - start));
    return { ...segment, i, visible, start, amount: lakh(TOTAL * segment.share * e), pct: Math.round(segment.share * 100 * e) };
  });

  return (
    <Section id="finance" labelledBy="fin-h" innerClassName="flex flex-col gap-10">
      <Reveal className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div className="flex max-w-[620px] flex-col gap-3.5">
          <Eyebrow>Finance &amp; reports</Eyebrow>
          <SectionTitle id="fin-h">Know what you earned, every day of the month.</SectionTitle>
        </div>
        <p className="max-w-[380px] text-[15px] leading-relaxed text-mute text-pretty">
          Payments, store sales and expenses roll into one report: by day, by plan, by branch.
        </p>
      </Reveal>

      <div ref={sectionRef} className="flex flex-wrap gap-5">
        <Reveal className="flex min-w-0 flex-[2_1_560px] flex-col border-[1.5px] border-ink bg-white">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3 px-[22px] pt-5 pb-2">
            <div className="mr-auto flex flex-col gap-1">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-mute2">Earnings · October 2026</span>
              <span className="font-display text-[32px] tracking-[-0.02em] tabular-nums">{lakh(TOTAL * e)}</span>
            </div>
            <span className="text-[13px] font-bold text-ok">▲ 12.4% vs September</span>
          </div>
          <EarningsChart e={e} done={done} />
        </Reveal>

        <Reveal delay={120} className="flex min-w-0 flex-[1_1_300px] flex-col gap-[18px] border-[1.5px] border-ink bg-white px-[22px] pt-5 pb-[22px]">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-mute2">Where it came from</span>
          <div className="relative h-[180px] w-[180px] self-center">
            <svg viewBox="0 0 180 180" width={180} height={180} role="img" aria-label="Revenue split pie chart" className="block -rotate-90">
              <circle cx={90} cy={90} r={64} fill="none" stroke="#efe8dd" strokeWidth={22} />
              {donut.map((d) => (
                <circle
                  key={d.label}
                  cx={90}
                  cy={90}
                  r={64}
                  fill="none"
                  stroke={d.color}
                  strokeWidth={focus === d.i ? 28 : 22}
                  strokeDasharray={`${d.visible.toFixed(2)} ${(CIRCUMFERENCE - d.visible).toFixed(2)}`}
                  strokeDashoffset={(-d.start).toFixed(2)}
                  onMouseEnter={() => setHoverSeg(d.i)}
                  onMouseLeave={() => setHoverSeg(null)}
                  className="cursor-pointer transition-[stroke-width] duration-200"
                />
              ))}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5">
              <span className="font-display text-[22px] tracking-[-0.02em]">
                {focus !== null ? `${Math.round(REVENUE_SEGMENTS[focus].share * 100)}%` : lakh(TOTAL * e)}
              </span>
              <span className="text-[11.5px] text-mute2">{focus !== null ? REVENUE_SEGMENTS[focus].label : "This month"}</span>
            </div>
          </div>
          <div className="flex flex-col">
            {donut.map((d) => (
              <div
                key={d.label}
                onMouseEnter={() => setHoverSeg(d.i)}
                onMouseLeave={() => setHoverSeg(null)}
                className={`flex cursor-default items-center gap-2.5 border-t border-wash py-2 transition-opacity duration-200 ${focus === null || focus === d.i ? "opacity-100" : "opacity-40"}`}
              >
                <span className="h-2.5 w-2.5 flex-none" style={{ background: d.color }} />
                <span className="flex-1 text-[13.5px]">{d.label}</span>
                <span className="text-[13px] tabular-nums text-mute">{d.amount}</span>
                <span className="w-9 text-right text-[13px] font-bold tabular-nums">{d.pct}%</span>
              </div>
            ))}
          </div>
        </Reveal>
      </div>

      <Reveal>
        <StatRow
          stats={[
            { label: "Collected", value: lakh(TOTAL * e) },
            { label: "Due this week", value: inr(38200 * e), tone: "text-accent" },
            { label: "Expenses", value: lakh(EXPENSES_TOTAL * e) },
            { label: "Net profit", value: lakh((TOTAL - EXPENSES_TOTAL) * e), tone: "text-ok" },
          ]}
        />
      </Reveal>
    </Section>
  );
}

const Y_TICKS = [0, 10000, 20000, 30000];
const MAX = 30000;
const LAST = EARNINGS.length - 1;

/**
 * The earnings line chart, drawn in real pixels: the SVG's coordinate system
 * is the container's own width, so axis labels stay 11px on a phone instead of
 * shrinking with a scaled viewBox, and the x-axis thins out when narrow.
 */
function EarningsChart({ e, done }: { e: number; done: boolean }) {
  const [boxRef, width] = useElementWidth<HTMLDivElement>(640);
  const [hoverDay, setHoverDay] = useState<number | null>(null);

  const narrow = width < 460;
  const W = Math.max(240, width);
  const H = narrow ? 210 : 240;
  const LEFT = narrow ? 34 : 44;
  const RIGHT = W - 12;
  const TOP = 16;
  const BOTTOM = H - 28;
  const step = (RIGHT - LEFT) / LAST;
  const x = (i: number) => LEFT + i * step;
  const y = (value: number) => TOP + (1 - value / MAX) * (BOTTOM - TOP);
  const line = EARNINGS.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(LAST)} ${BOTTOM} L${LEFT} ${BOTTOM} Z`;
  const xTicks = narrow ? [1, 10, 20, 31] : [1, 5, 10, 15, 20, 25, 31];

  function trackPointer(clientX: number, rect: DOMRect) {
    const viewX = ((clientX - rect.left) / rect.width) * W;
    const day = Math.max(0, Math.min(LAST, Math.round((viewX - LEFT) / step)));
    setHoverDay((current) => (current === day ? current : day));
  }

  return (
    <div ref={boxRef} className="relative px-2.5 pb-2.5">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-label="Daily earnings line chart for October"
        onMouseMove={(event) => trackPointer(event.clientX, event.currentTarget.getBoundingClientRect())}
        onTouchMove={(event) => trackPointer(event.touches[0].clientX, event.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setHoverDay(null)}
        onTouchEnd={() => setHoverDay(null)}
        className="block max-w-full cursor-crosshair touch-pan-y overflow-visible"
      >
        {Y_TICKS.map((tick) => (
          <g key={tick}>
            <line x1={LEFT} x2={RIGHT} y1={y(tick)} y2={y(tick)} stroke="#efe8dd" />
            <text x={LEFT - 8} y={y(tick) + 4} textAnchor="end" fontSize={11} fill="#a99d91">
              {tick ? `${tick / 1000}k` : "0"}
            </text>
          </g>
        ))}
        {xTicks.map((day, i) => (
          <text
            key={day}
            x={x(day - 1)}
            y={H - 6}
            textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
            fontSize={11}
            fill="#a99d91"
          >
            Oct {day}
          </text>
        ))}
        <path d={area} fill="#bf3b15" fillOpacity={(0.08 * e).toFixed(3)} />
        <path
          d={line}
          fill="none"
          stroke="#bf3b15"
          strokeWidth={2.25}
          strokeLinejoin="round"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={1 - e}
        />
        {done ? (
          <g>
            <circle cx={x(LAST)} cy={y(EARNINGS[LAST])} r={6} fill="#bf3b15" className="animate-[lp-ring_1.8s_ease-out_infinite] [transform-box:fill-box] [transform-origin:center]" />
            <circle cx={x(LAST)} cy={y(EARNINGS[LAST])} r={4} fill="#bf3b15" stroke="#fff" strokeWidth={1.5} />
            <text x={x(LAST)} y={y(EARNINGS[LAST]) - 12} textAnchor="end" fontSize={11} fontWeight={700} fill="#bf3b15">
              Today
            </text>
          </g>
        ) : null}
        {hoverDay !== null ? (
          <g>
            <line x1={x(hoverDay)} x2={x(hoverDay)} y1={TOP} y2={BOTTOM} stroke="#1b1512" strokeDasharray="3 3" />
            <circle cx={x(hoverDay)} cy={y(EARNINGS[hoverDay])} r={5} fill="#fff" stroke="#bf3b15" strokeWidth={2.25} />
          </g>
        ) : null}
      </svg>
      {hoverDay !== null ? (
        <div
          className="pointer-events-none absolute top-1 flex -translate-x-1/2 flex-col gap-0.5 bg-ink px-2.5 py-[7px] whitespace-nowrap text-paper"
          style={{ left: Math.min(Math.max(x(hoverDay) + 10, 56), W - 36) }}
        >
          <span className="text-[11px] text-on-ink-mute">{hoverDay + 1} October</span>
          <span className="text-sm font-bold">{inr(EARNINGS[hoverDay])}</span>
        </div>
      ) : null}
    </div>
  );
}
