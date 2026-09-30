import type { StatusTone } from "../../status-labels";
import type { SystemStatusStep, CreditLevel } from "../../overview-logic";
import { BUY_CREDITS_HREF } from "../../overview-logic";

/** On the dark panel: green and amber are the lighter on-ink variants, red
 * keeps this page's existing accent-on-ink treatment. */
const DOT: Record<StatusTone, string> = {
  ok: "bg-positive-on-ink",
  warn: "bg-hi",
  bad: "bg-accent",
  unknown: "bg-mute3",
};
const TEXT: Record<StatusTone, string> = {
  ok: "text-positive-on-ink",
  warn: "text-hi",
  bad: "text-accent",
  unknown: "text-mute3",
};

function Chip({ step }: { step: SystemStatusStep | null }) {
  if (!step) return null;
  return (
    <span className={`flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] ${TEXT[step.tone]}`}>
      <span aria-hidden className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${DOT[step.tone]}`} />
      {step.label}
    </span>
  );
}

/**
 * The first thing an owner reads: is WhatsApp connected, are automations
 * running, and how many credits are left. The balance is the one dominant
 * number; used/purchased are demoted to a single quiet line. "Buy credits"
 * only appears here once the balance is low or gone — a healthy balance does
 * not get a purchase button at the top of the page.
 */
export function OverviewSummary({
  connectionStep,
  automationStep,
  credits,
  creditsUsedThisMonth,
}: {
  connectionStep: SystemStatusStep | null;
  automationStep: SystemStatusStep | null;
  credits: { balance: number; purchasedTotal: number; level: CreditLevel } | null;
  /** null when the month's stats couldn't be loaded. */
  creditsUsedThisMonth: number | null;
}) {
  const secondary = credits
    ? [
        creditsUsedThisMonth !== null ? `${creditsUsedThisMonth.toLocaleString("en-IN")} used this month` : null,
        credits.purchasedTotal > 0 ? `${credits.purchasedTotal.toLocaleString("en-IN")} purchased in total` : null,
      ].filter((part): part is string => part !== null)
    : [];

  return (
    <section aria-label="WhatsApp summary" className="flex flex-col gap-4 bg-ink p-4 text-paper md:p-5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
        <Chip step={connectionStep} />
        <Chip step={automationStep} />
      </div>

      {credits ? (
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span
              className={`font-display text-[40px] leading-none tracking-[-0.03em] tabular-nums md:text-[48px] ${
                credits.level === "exhausted" ? "text-accent" : credits.level === "low" ? "text-hi" : ""
              }`}
            >
              {credits.balance.toLocaleString("en-IN")}
            </span>
            <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-mute3">
              {credits.level === "exhausted" ? "credits — none left" : "credits available"}
            </span>
          </div>
          {credits.level !== "healthy" ? (
            <a
              href={BUY_CREDITS_HREF}
              className="press-scale flex min-h-[44px] items-center justify-center bg-accent px-5 text-[12.5px] font-bold text-paper transition-colors hover:bg-paper hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper"
            >
              Buy credits
            </a>
          ) : null}
        </div>
      ) : (
        <p className="text-[12.5px] leading-relaxed text-paper/70">
          We couldn&apos;t load your credit balance just now. Refresh the page to try again.
        </p>
      )}

      <p className="max-w-xl text-[11.5px] leading-relaxed text-paper/60">
        {secondary.length > 0 ? `${secondary.join(" · ")}. ` : ""}
        Sender mode: <strong className="font-bold text-paper/80">MyFitDesk</strong> — we send WhatsApp messages on your
        gym&apos;s behalf, billed against your credits.
      </p>
    </section>
  );
}
