import type { UsageLevel, ValidityLevel } from "@/features/billing/plan-usage";
import { usageTone } from "@/features/billing/plan-usage";

/** Fill colour for the three tones this app already uses everywhere else
 * (see BillingTone in features/billing/access.ts) — never a new colour. */
function fillClass(tone: "neutral" | "warn" | "stop"): string {
  if (tone === "stop") return "bg-accent";
  if (tone === "warn") return "bg-accent/60";
  return "bg-ink";
}

/**
 * One usage/validity row: a label, the "used / limit" (or "N days
 * remaining") line, and a status bar in the tone that line's level maps to.
 * Shared by the Subscription page's detailed panel and Overview's compact
 * widget so the two can never render the same number two different ways.
 */
export function PlanUsageBar({
  label,
  valueLabel,
  percent,
  level,
  sublabel,
  compact = false,
}: {
  label: string;
  /** "72 / 100", "24 days remaining", "Unlimited". */
  valueLabel: string;
  /** 0–100+, or null for an unlimited resource (no bar drawn, just the
   * label). */
  percent: number | null;
  level: UsageLevel | ValidityLevel | "unlimited";
  /** "72% used", "Limit reached", "Over limit" — the short status word,
   * shown next to the bar rather than repeating the raw numbers. */
  sublabel?: string;
  compact?: boolean;
}) {
  const tone = usageTone(level);
  const width = percent === null ? 100 : Math.min(100, Math.max(0, percent));

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className={`font-bold text-ink ${compact ? "text-[10.5px]" : "text-[11.5px]"}`}>{label}</span>
        <span className={`font-bold text-ink ${compact ? "text-[10.5px]" : "text-[11.5px]"}`}>{valueLabel}</span>
      </div>
      {percent !== null ? (
        <div
          className={`w-full bg-sand ${compact ? "h-1.5" : "h-2"}`}
          role="progressbar"
          aria-valuenow={Math.round(width)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={label}
        >
          <div className={`h-full ${fillClass(tone)}`} style={{ width: `${width}%` }} />
        </div>
      ) : null}
      {sublabel && !compact ? <span className="text-[10px] text-mute">{sublabel}</span> : null}
    </div>
  );
}
