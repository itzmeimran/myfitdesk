"use client";

import { useEffect, useState } from "react";
import { InsightIcon, PaperclipIcon } from "@/core/ui/icons";
import { RECEIPT_ROWS, WHATSAPP_FUTURE, WHATSAPP_RULES } from "../content";
import { Reveal } from "./Reveal";
import { Section, SectionIntro } from "./primitives";

/**
 * Phase 0 idle · 1 trigger chip · 2 typing · 3 message sent · 4 member replies.
 * How long each phase lasts before the next, in ms.
 */
const PHASE_MS = [350, 900, 1100, 2400, 2800] as const;

/** A scripted WhatsApp conversation per automation rule; picking a rule restarts its script. */
export function WhatsAppSection() {
  const [ruleIndex, setRuleIndex] = useState(0);
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (phase < 4) {
        setPhase(phase + 1);
      } else {
        setPhase(0);
        setRuleIndex((i) => (i + 1) % WHATSAPP_RULES.length);
      }
    }, PHASE_MS[phase]);
    return () => clearTimeout(timer);
  }, [phase, ruleIndex]);

  const rule = WHATSAPP_RULES[ruleIndex];
  const read = phase >= 4;

  return (
    <Section dark id="whatsapp" labelledBy="wa-h" innerClassName="grid grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] items-start gap-[clamp(40px,6vw,80px)]">
      <div className="flex flex-col gap-8">
        <Reveal>
          <SectionIntro
            onDark
            eyebrow="WhatsApp automation"
            titleId="wa-h"
            title="Messages that send themselves."
            lead="Connect WhatsApp and enable the automations you want. MyFitDesk sends approved messages when expiry, payment, first-membership and product-sale events occur."
            leadClassName="max-w-none"
          />
        </Reveal>
        <Reveal delay={80} className="flex flex-col border-b border-ink-rule">
          {WHATSAPP_RULES.map((item, i) => {
            const on = i === ruleIndex;
            return (
              <button
                key={item.title}
                type="button"
                aria-pressed={on}
                onClick={() => { setRuleIndex(i); setPhase(0); }}
                className={`grid cursor-pointer grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3.5 border-t border-ink-rule py-4 text-left text-paper transition-opacity duration-[350ms] ${on ? "opacity-100" : "opacity-50"}`}
              >
                <span className={`text-xs font-bold tabular-nums transition-colors duration-[350ms] ${on ? "text-hi" : "text-mute3"}`}>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="flex min-w-0 flex-col gap-[3px]">
                  <span className="text-[15.5px] font-bold">{item.title}</span>
                  <span className="text-[13px] text-mute3">{item.rule}</span>
                </span>
                <span aria-hidden className="flex h-[18px] w-[34px] items-center justify-end border-[1.5px] border-ok-on-ink p-0.5">
                  <span className="h-2.5 w-2.5 bg-ok-on-ink" />
                </span>
              </button>
            );
          })}
          <div className="border-t border-ink-rule py-4">
            <div className="mb-2.5 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-mute3">
              <span className="border border-ink-rule px-1.5 py-0.5 text-hi">Future</span>
              Not connected yet
            </div>
            <p className="text-[13px] leading-relaxed text-mute3">
              {WHATSAPP_FUTURE.join(" · ")}
            </p>
          </div>
        </Reveal>
      </div>

      <Reveal delay={120}>
        <div aria-label="WhatsApp conversation preview" className="flex flex-col bg-paper text-ink">
          <div className="flex items-center gap-3 border-b border-line px-[18px] py-3.5">
            <span className="flex h-9 w-9 flex-none items-center justify-center bg-ink text-xs font-bold text-hi">EC</span>
            <div className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="text-[14.5px] font-bold">Emily Carter</span>
              <span className="text-xs text-mute2">Automated through MyFitDesk</span>
            </div>
            <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-ok">Auto</span>
          </div>

          <div className="flex min-h-[440px] flex-col justify-end gap-3 px-[18px] py-[22px]">
            {phase >= 1 ? (
              <div className="flex animate-[lp-rise_.45s_ease-out_both] items-center gap-2 self-center border border-track px-3 py-1.5 text-xs text-mute">
                <InsightIcon size={13} className="text-accent" aria-hidden />
                <span><strong className="text-ink">Trigger</strong> · {rule.trigger}</span>
              </div>
            ) : null}

            {phase === 2 ? (
              <div className="flex animate-[lp-rise_.3s_ease-out_both] gap-[5px] self-end bg-ink px-3.5 py-3" aria-label="Typing">
                {[0, 0.15, 0.3].map((delay) => (
                  <span key={delay} style={{ animationDelay: `${delay}s` }} className="h-1.5 w-1.5 animate-[lp-pulse_1s_ease-in-out_infinite] rounded-full bg-paper" />
                ))}
              </div>
            ) : null}

            {phase >= 3 ? (
              <>
                <div className="flex w-[min(300px,86%)] animate-[lp-rise_.4s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-2 self-end bg-ink px-2 pt-2 pb-2.5 text-paper">
                  {rule.kind === "receipt" ? <ReceiptCard /> : null}
                  {rule.kind === "expiry" ? <ExpiryCard /> : null}
                  {rule.kind === "welcome" ? <WelcomeCard /> : null}
                  {rule.kind === "invoice" ? <InvoiceCard /> : null}
                  <span className="px-1.5 text-sm leading-normal text-pretty">{rule.message}</span>
                  <span className={`self-end px-1.5 text-[11px] transition-colors duration-[400ms] ${read ? "text-hi" : "text-mute3"}`}>
                    7:00 AM · {read ? "Read" : "Delivered"}
                  </span>
                </div>
              </>
            ) : null}

          </div>

          <div className="flex justify-between gap-3 border-t border-line px-[18px] py-3 text-xs text-mute2">
            <span>Sent automatically when enabled</span>
            <span>Tracked in Message History</span>
          </div>
        </div>
      </Reveal>
    </Section>
  );
}

function ReceiptCard() {
  return (
    <div className="relative flex flex-col overflow-hidden bg-white text-ink">
      <div className="flex items-center justify-between gap-2 bg-wash px-3 py-2.5">
        <span className="text-[10.5px] font-bold uppercase tracking-[0.14em]">Payment receipt</span>
        <span className="text-[11px] text-mute">INV-0412</span>
      </div>
      <div className="flex flex-col px-3 pt-1.5 pb-2.5">
        {RECEIPT_ROWS.map(([key, value], i) => (
          <div key={key} style={{ animationDelay: `${0.15 + i * 0.07}s` }} className="flex animate-[lp-bump_.35s_ease-out_both] justify-between gap-2.5 border-b border-dashed border-line py-[5px] text-[12.5px]">
            <span className="text-mute2">{key}</span>
            <span className="font-medium">{value}</span>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-2.5 pt-2">
          <span className="flex items-center gap-2 text-xs font-bold">
            Total paid
            <span className="-rotate-6 animate-[lp-pop_.45s_cubic-bezier(.2,.8,.3,1.2)_.5s_both] border-[1.5px] border-ok px-1.5 py-0.5 text-[10px] tracking-[0.14em] text-ok">PAID</span>
          </span>
          <span className="font-display text-lg tracking-[-0.02em]">₹12,000</span>
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-3 py-2 text-xs text-mute">
        <PaperclipIcon size={14} className="text-accent" aria-hidden />
        Receipt image · included with message
      </div>
    </div>
  );
}

function WelcomeCard() {
  return (
    <div className="flex flex-col gap-2 bg-white p-3 text-ink">
      <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-accent">First membership confirmed</span>
      <span className="font-display text-lg tracking-[-0.02em]">Welcome, Emily</span>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
        <span className="text-mute2">Member ID</span><span className="text-right font-medium">MFD-1042</span>
        <span className="text-mute2">Plan</span><span className="text-right font-medium">Gold · 6 months</span>
        <span className="text-mute2">Expires</span><span className="text-right font-medium">12 Apr 2027</span>
      </div>
    </div>
  );
}

function InvoiceCard() {
  return (
    <div className="flex items-center gap-3 bg-white p-3 text-ink">
      <span className="flex h-11 w-10 flex-none items-center justify-center bg-accent text-[10px] font-bold tracking-[0.08em] text-white">PDF</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] font-bold">INV-0413.pdf</span>
        <span className="text-[11.5px] text-mute2">Product-sale invoice</span>
      </span>
      <PaperclipIcon size={15} className="text-accent" aria-hidden />
    </div>
  );
}

function ExpiryCard() {
  return (
    <div className="flex flex-col gap-2.5 bg-white p-3 text-ink">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-accent">Plan expiring</span>
        <span className="text-[11px] text-mute">ID 1042</span>
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="font-display text-lg tracking-[-0.02em]">Gold · 6 months</span>
        <span className="text-[12.5px] text-mute">Ends 12 Apr 2027 · 7 days left</span>
      </div>
      <div className="h-1 bg-wash">
        <div className="h-1 w-[96%] origin-left animate-[lp-grow-x_1s_cubic-bezier(.2,.7,.2,1)_.2s_both] bg-accent" />
      </div>
      <div className="flex justify-between text-xs text-mute2">
        <span>Renew for</span>
        <span className="font-bold text-ink">₹12,000</span>
      </div>
    </div>
  );
}
