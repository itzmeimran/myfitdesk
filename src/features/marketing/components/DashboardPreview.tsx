"use client";

import { useState } from "react";
import { IconButton } from "@/components/IconButton";
import { HideIcon, NextIcon, ShowIcon, WhatsAppIcon } from "@/core/ui/icons";
import { DASH_ATTENTION, DASH_LEADS, DASH_STATS, EARNINGS } from "../content";
import { easeOutCubic, useInterval, useProgress } from "../hooks";
import { TONE_TEXT } from "./primitives";

const COLLECTED = EARNINGS.reduce((sum, value) => sum + value, 0);
const WA_TOTAL = 5002;
const LABEL = "text-[10.5px] font-bold uppercase tracking-[0.14em] text-mute";
const PANEL = "border-[1.5px] border-line bg-paper";

/**
 * The hero's dashboard illustration: figures count up on load, the leads
 * pipeline highlights each stage in turn, the WhatsApp counter ticks, and the
 * Collected amount hides behind a toggle (as it does on the real Overview).
 */
export function DashboardPreview() {
  const progress = easeOutCubic(useProgress(true, 1400, 500));
  const [stage, setStage] = useState(0);
  const [extraSent, setExtraSent] = useState(0);
  const [hidden, setHidden] = useState(true);

  useInterval(() => setStage((s) => (s + 1) % 4), 2600);
  useInterval(() => setExtraSent((n) => n + 1), 3500);

  const count = (value: number) => String(Math.round(value * progress));
  const sent = Math.round(91 * progress) + extraSent;

  return (
    <div
      aria-label="Dashboard preview"
      className="flex animate-[lp-rise_.9s_cubic-bezier(.2,.7,.2,1)_.15s_both] flex-col border-[1.5px] border-ink bg-[#fbf7f1]"
    >
      <div className="flex items-center gap-2.5 border-b-[1.5px] border-ink bg-white px-[18px] py-3.5">
        <span className="text-[11px] font-bold uppercase tracking-[0.14em]">Dashboard</span>
        <span className="text-xs text-mute2">Today</span>
        <span className="ml-auto flex items-center gap-[7px] text-xs text-ok">
          <span className="h-[7px] w-[7px] animate-[lp-pulse_1.8s_ease-in-out_infinite] rounded-full bg-ok" />
          Live
        </span>
      </div>

      <div className="flex flex-col gap-3.5 p-4">
        <div className={`grid grid-cols-2 ${PANEL} bg-paper`}>
          {DASH_STATS.map((stat, i) => (
            <div
              key={stat.label}
              className={`flex flex-col gap-1 px-4 py-3.5 ${i % 2 ? "border-l-[1.5px] border-line" : ""} ${i > 1 ? "border-t-[1.5px] border-line" : ""}`}
            >
              <span className={LABEL}>{stat.label}</span>
              <span className={`font-display text-[26px] leading-[1.1] tracking-[-0.02em] tabular-nums ${TONE_TEXT[stat.tone]}`}>
                {count(stat.value)}
              </span>
              <span className="min-h-4 text-xs text-mute2">{stat.sub}</span>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.14em]">Needs attention</span>
          {DASH_ATTENTION.map((item, i) => (
            <div
              key={item.title}
              style={{ animationDelay: `${0.6 + i * 0.15}s` }}
              className={`flex animate-[lp-bump_.5s_ease-out_both] items-center gap-3.5 px-3.5 py-2.5 ${PANEL}`}
            >
              <span className="font-display text-xl">{item.count}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="text-[13.5px] font-bold">{item.title}</span>
                <span className="text-xs text-mute">{item.sub}</span>
              </div>
              <NextIcon size={16} className="text-mute" aria-hidden />
            </div>
          ))}
        </div>

        <div className={`flex flex-col gap-3 px-4 py-3.5 ${PANEL}`}>
          <div className="flex items-center gap-2.5">
            <span className={LABEL}>Leads pipeline</span>
            <span className="ml-auto text-[12.5px] font-bold text-accent">View all →</span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-3 min-[480px]:grid-cols-4">
            {DASH_LEADS.map((lead, i) => (
              <div
                key={lead.label}
                className={`flex flex-col gap-0.5 border-b-[1.5px] pb-1.5 transition-colors duration-[400ms] ${i === stage ? "border-ink" : "border-transparent"}`}
              >
                <span className={`font-display text-xl ${TONE_TEXT[lead.tone]}`}>{count(lead.value)}</span>
                <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-mute">{lead.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className={`flex flex-col gap-2.5 px-4 py-3.5 ${PANEL}`}>
          <div className="flex items-center gap-2">
            <WhatsAppIcon size={15} className="text-mute" aria-hidden />
            <span className={LABEL}>WhatsApp messages</span>
            <span className="ml-auto text-[12.5px] font-bold text-accent">Manage →</span>
          </div>
          <div className="h-[7px] bg-wash">
            <div
              className="h-full bg-[#1f8a6a] transition-[width] duration-[600ms]"
              style={{ width: `${Math.max(0.5, (sent / WA_TOTAL) * 100).toFixed(2)}%` }}
            />
          </div>
          <div className="flex justify-between gap-3 text-[12.5px] text-mute">
            <span>
              Sent <strong className="tabular-nums text-ink">{sent.toLocaleString("en-US")}</strong> msgs
            </span>
            <span>
              Remaining <strong className="tabular-nums text-ink">{(WA_TOTAL - sent).toLocaleString("en-US")}</strong> msgs
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3 bg-ink px-4 py-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-hi">Collected this month</span>
            <span
              className={`font-display text-xl tabular-nums text-paper ${hidden ? "tracking-[0.12em]" : "tracking-[-0.02em]"}`}
              aria-live="polite"
            >
              {hidden ? "●●●●●●" : "₹" + COLLECTED.toLocaleString("en-IN")}
            </span>
          </div>
          <IconButton
            variant="dark"
            icon={hidden ? HideIcon : ShowIcon}
            label={hidden ? "Show amount" : "Hide amount"}
            onClick={() => setHidden((value) => !value)}
          />
        </div>
      </div>
    </div>
  );
}
