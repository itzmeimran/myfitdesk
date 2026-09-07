import { TrendUpIcon, TrendDownIcon, TrendFlatIcon } from "@/core/ui/icons";
import { formatPercentChange } from "../format";
import type { Comparison, CountComparison } from "../types";

/**
 * A KPI tile: label, figure, and an optional change against the previous
 * equivalent period.
 *
 * The delta is the careful part. A percentage is only rendered when there
 * is a previous figure to divide by — when the previous period recorded
 * nothing, the card says so in words instead of showing "+100%" or a
 * division by zero. Direction colour is never the only signal either: the
 * arrow glyph and the written comparison carry it too.
 */
export function SummaryCard({
  label,
  value,
  hint,
  comparison,
  comparisonLabel,
  emphasis,
}: {
  label: string;
  value: string;
  hint?: string;
  comparison?: Comparison | CountComparison | null;
  comparisonLabel?: string;
  emphasis?: boolean;
}) {
  return (
    <div
      className={`flex min-h-[104px] flex-col justify-between gap-2 border-[1.5px] p-3 ${
        emphasis ? "border-ink bg-sand/50" : "border-line"
      }`}
    >
      <span className="text-[9px] font-bold uppercase leading-tight tracking-[0.12em] text-mute">
        {label}
      </span>
      <span className="font-display text-[19px] leading-none tracking-[-0.025em]">{value}</span>
      {/* A hint used to render only when there was NO comparison, so a card
          passing both silently lost it. That hid the one thing the revenue
          card exists to explain — why net differs from what was collected —
          leaving "NET REVENUE" on screen with nothing accounting for it.
          Both now show, hint beneath the delta. */}
      {comparison || hint ? (
        <span className="flex flex-col gap-0.5">
          {comparison ? (
            <DeltaLine comparison={comparison} comparisonLabel={comparisonLabel ?? "previous period"} />
          ) : null}
          {hint ? <span className="text-[10px] leading-snug text-mute">{hint}</span> : null}
        </span>
      ) : (
        <span className="text-[10px]">&nbsp;</span>
      )}
    </div>
  );
}

function DeltaLine({
  comparison,
  comparisonLabel,
}: {
  comparison: Comparison | CountComparison;
  comparisonLabel: string;
}) {
  const percent = formatPercentChange(comparison.percentChange);
  const previousIsZero = "previousMinor" in comparison
    ? comparison.previousMinor === 0
    : comparison.previous === 0;

  if (percent === null) {
    return (
      <span className="text-[10px] leading-snug text-mute">
        {previousIsZero
          ? `Nothing recorded in ${comparisonLabel}, so there is no change to compare.`
          : `No comparison available for ${comparisonLabel}.`}
      </span>
    );
  }

  return (
    <span
      className={`flex items-center gap-1 text-[10px] font-bold leading-snug ${
        comparison.direction === "up"
          ? "text-[#0a8a6f]"
          : comparison.direction === "down"
            ? "text-accent"
            : "text-mute"
      }`}
    >
      {comparison.direction === "up" ? (
        <TrendUpIcon size={12} className="flex-shrink-0" aria-hidden />
      ) : comparison.direction === "down" ? (
        <TrendDownIcon size={12} className="flex-shrink-0" aria-hidden />
      ) : (
        <TrendFlatIcon size={12} className="flex-shrink-0" aria-hidden />
      )}
      <span>
        {percent}{" "}
        <span className="font-normal text-mute">vs {comparisonLabel}</span>
      </span>
    </span>
  );
}
