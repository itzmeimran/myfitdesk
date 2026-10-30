"use client";

import { useState } from "react";
import { LEAD_COLUMNS, LEAD_MOVERS, LEAD_NOTES } from "../content";
import { useInterval } from "../hooks";
import { Reveal } from "./Reveal";
import { Eyebrow, Section, SectionTitle, StatRow } from "./primitives";

/** A kanban board where one enquiry walks across the four stages, then the next one starts. */
export function LeadsSection() {
  const [stage, setStage] = useState(0);
  const [round, setRound] = useState(0);
  useInterval(() => {
    if (stage < LEAD_COLUMNS.length - 1) setStage(stage + 1);
    else {
      setStage(0);
      setRound(round + 1);
    }
  }, 2600);

  const mover = LEAD_MOVERS[round % LEAD_MOVERS.length];
  const joined = 9 + round + (stage === 3 ? 1 : 0);
  const total = 33 + round + 1;

  return (
    <Section id="leads" labelledBy="lead-h" innerClassName="flex flex-col gap-10">
      <Reveal className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div className="flex max-w-[620px] flex-col gap-3.5">
          <Eyebrow>Leads &amp; sales</Eyebrow>
          <SectionTitle id="lead-h">From first enquiry to paid member.</SectionTitle>
        </div>
        <p className="max-w-[380px] text-[15px] leading-relaxed text-mute text-pretty">
          Capture walk-ins, calls and Instagram enquiries. Book trials, set follow-ups and see who is ready to join.
        </p>
      </Reveal>

      <Reveal delay={80} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3">
        {LEAD_COLUMNS.map((column, j) => {
          const here = j === stage;
          const count = column.count + (j === 3 ? round : 0) + (here ? 1 : 0);
          return (
            <div key={column.label} className="flex flex-col gap-2 bg-wash pb-3.5 sm:min-h-[280px]">
              <div className={`h-0.5 transition-colors duration-[400ms] ${here ? "bg-accent" : "bg-track"}`} />
              <div className="flex items-center justify-between gap-2.5 px-3.5 pt-2 pb-1">
                <span className="text-[11px] font-bold uppercase tracking-[0.12em]">{column.label}</span>
                <span className={`text-[13px] font-bold tabular-nums transition-colors duration-[400ms] ${here ? "text-accent" : "text-ink"}`}>
                  {count}
                </span>
              </div>
              <div className="flex flex-col gap-2 px-2.5">
                {here ? (
                  <div key={`${round}-${stage}`} className="flex animate-[lp-swap_.5s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-1 bg-ink p-3 text-paper">
                    <div className="flex justify-between gap-2">
                      <span className="text-sm font-bold">{mover.name}</span>
                      <span className="text-[11px] text-mute3">{mover.source}</span>
                    </div>
                    <span className="flex items-center gap-[7px] text-[12.5px] text-hi">
                      <span className="h-1.5 w-1.5 animate-[lp-pulse_1.4s_ease-in-out_infinite] rounded-full bg-hi" />
                      {LEAD_NOTES[j]}
                    </span>
                  </div>
                ) : null}
                {column.cards.map(([name, note]) => (
                  <div key={name} className="flex flex-col gap-[3px] bg-white px-3 py-[11px]">
                    <span className="text-[13.5px] font-bold">{name}</span>
                    <span className="text-xs text-mute2">{note}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </Reveal>

      <Reveal>
        <StatRow
          stats={[
            { label: "Conversion this month", value: Math.round((joined / total) * 100) + "%" },
            { label: "Average days to join", value: "4" },
            { label: "Follow-ups due today", value: "6" },
          ]}
        />
      </Reveal>
    </Section>
  );
}
