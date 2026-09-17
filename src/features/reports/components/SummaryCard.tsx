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
  hero,
}: {
  label: string;
  value: string;
  hint?: string;
  comparison?: Comparison | CountComparison | null;
  comparisonLabel?: string;
  emphasis?: boolean;
  /** The one solid-filled, white-on-accent tile that leads a KPI band —
   * matches the imported Financial Reports design's own "hero" tile, which
   * is visually distinct from every plain (bordered) card beside it, `emphasis`
   * included. Takes priority over `emphasis` when both are passed. */
  hero?: boolean;
}) {
  return (
    <div
      className={`flex min-h-[104px] min-w-0 flex-col justify-between gap-2 border-[1.5px] p-3 ${
        hero
          ? "border-accent bg-accent text-paper"
          : emphasis
            ? "border-ink bg-sand/50"
            : "border-line"
      }`}
    >
      <span
        className={`break-words text-[9px] font-bold uppercase leading-tight tracking-[0.12em] ${
          hero ? "text-on-accent" : "text-mute"
        }`}
      >
        {label}
      </span>
      {/* `value` is often business data (a branch, plan or category name),
          not a fixed label — `break-words` keeps a name with no spaces at
          all from forcing this card, and the grid row it sits in, wider
          than the viewport. */}
      <span
        className={`break-words font-display text-[19px] leading-none tracking-[-0.025em] ${hero ? "text-paper" : ""}`}
      >
        {value}
      </span>
      {/* A hint used to render only when there was NO comparison, so a card
          passing both silently lost it. That hid the one thing the revenue
          card exists to explain — why net differs from what was collected —
          leaving "NET REVENUE" on screen with nothing accounting for it.
          Both now show, hint beneath the delta. */}
      {comparison || hint ? (
        <span className="flex min-w-0 flex-col gap-0.5">
          {comparison ? (
            <DeltaLine comparison={comparison} comparisonLabel={comparisonLabel ?? "previous period"} hero={hero} />
          ) : null}
          {/* Hints often embed a business name too (e.g. "{category} · {date}") —
              same break-words reasoning as `value` above. */}
          {hint ? (
            <span className={`break-words text-[10px] leading-snug ${hero ? "text-on-accent" : "text-mute"}`}>
              {hint}
            </span>
          ) : null}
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
  hero,
}: {
  comparison: Comparison | CountComparison;
  comparisonLabel: string;
  hero?: boolean;
}) {
  const percent = formatPercentChange(comparison.percentChange);
  const previousIsZero = "previousMinor" in comparison
    ? comparison.previousMinor === 0
    : comparison.previous === 0;

  if (percent === null) {
    return (
      <span className={`text-[10px] leading-snug ${hero ? "text-on-accent" : "text-mute"}`}>
        {previousIsZero
          ? `Nothing recorded in ${comparisonLabel}, so there is no change to compare.`
          : `No comparison available for ${comparisonLabel}.`}
      </span>
    );
  }

  return (
    <span
      className={`flex items-center gap-1 text-[10px] font-bold leading-snug ${
        hero
          ? "text-paper"
          : comparison.direction === "up"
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
        <span className={`font-normal ${hero ? "text-on-accent" : "text-mute"}`}>vs {comparisonLabel}</span>
      </span>
    </span>
  );
}
