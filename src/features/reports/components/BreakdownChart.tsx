"use client";

import { useRef, useState } from "react";
import { formatMinor } from "@/core/money/format";
import { CHART_SURFACE, STATUS_COLOR, seriesColor } from "../chart-theme";
import { formatShare } from "../format";
import type { BreakdownSlice } from "../types";
import { ChartCard } from "./ChartCard";
import { useElementWidth } from "./use-element-width";

/**
 * Part-to-whole for a small set of revenue categories.
 *
 * Form is chosen from the data, not from taste: a donut is only drawn for
 * three or more slices. Two slices in a ring is a pie chart asking the
 * reader to compare two arcs when two bars would answer instantly, and one
 * slice is a full circle saying nothing at all — those fall back to bars.
 *
 * Colour follows the category, keyed by its position in the *entity* order
 * the server produced, so highlighting or filtering never repaints the
 * others. Every slice carries its own written label, amount and share
 * beside the mark, which is what allows the third palette slot to ship
 * below 3:1 against the surface.
 */
export function BreakdownChart({
  eyebrow,
  title,
  description,
  slices,
  currency,
  formatValue,
  totalLabel,
  emptyMessage,
  footnote,
  categoryColumnLabel = "Category",
  valueColumnLabel = "Amount",
  countColumnLabel = "Payments",
  countNoun = "payment",
}: {
  eyebrow: string;
  title: string;
  description?: string;
  slices: BreakdownSlice[];
  /** Required unless `formatValue` is given — every existing (money) caller
   * keeps passing this and gets the same `formatMinor` output as before. */
  currency?: string;
  /** How to render a slice's `amountMinor` for display — despite the field
   * name (unchanged, so `BreakdownSlice` stays the one shared shape every
   * report breakdown already uses), it's just "the number this slice's
   * share is computed from," not necessarily money. Defaults to
   * `formatMinor(value, currency)` for the existing revenue/expense
   * callers; a non-money caller (e.g. lead counts) passes its own
   * formatter and can omit `currency` entirely. */
  formatValue?: (value: number) => string;
  totalLabel: string;
  emptyMessage: string;
  footnote?: string;
  /** Table-view column headers — default to the money-breakdown wording
   * every existing caller already expects; a non-money caller overrides
   * whichever of these no longer fit (e.g. "Source"/"Leads"/"Converted"). */
  categoryColumnLabel?: string;
  valueColumnLabel?: string;
  countColumnLabel?: string;
  /** Singular noun for a slice's `count` in its aria-label, e.g. "payment"
   * (→ "3 payments") or "converted lead" (→ "1 converted lead"). */
  countNoun?: string;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const total = slices.reduce((sum, s) => sum + s.amountMinor, 0);
  const asDonut = slices.length >= 3 && total > 0;
  const format = formatValue ?? ((v: number) => formatMinor(v, currency ?? "INR"));

  return (
    <ChartCard
      eyebrow={eyebrow}
      title={title}
      description={description}
      footnote={footnote}
      tableCaption={`${title} — ${valueColumnLabel.toLowerCase()} and share for each ${categoryColumnLabel.toLowerCase()}`}
      tableHead={[categoryColumnLabel, valueColumnLabel, "Share", countColumnLabel]}
      tableRows={slices.map((s) => [
        s.label,
        format(s.amountMinor),
        formatShare(s.share),
        s.count,
      ])}
    >
      {slices.length === 0 || total === 0 ? (
        <p className="py-6 text-center text-[11.5px] text-mute">{emptyMessage}</p>
      ) : (
        <div className={asDonut ? "flex flex-col gap-4 sm:flex-row sm:items-center" : "flex flex-col gap-3"}>
          {asDonut ? (
            <Donut
              slices={slices}
              total={total}
              formatValue={format}
              totalLabel={totalLabel}
              activeKey={activeKey}
              onActiveKey={setActiveKey}
            />
          ) : null}

          <ul className="flex min-w-0 flex-1 flex-col gap-2">
            {slices.map((slice, index) => {
              const color = seriesColor(index);
              const dimmed = activeKey !== null && activeKey !== slice.key;
              return (
                <li key={slice.key}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveKey(slice.key)}
                    onMouseLeave={() => setActiveKey(null)}
                    onFocus={() => setActiveKey(slice.key)}
                    onBlur={() => setActiveKey(null)}
                    onClick={() => setActiveKey(activeKey === slice.key ? null : slice.key)}
                    aria-pressed={activeKey === slice.key}
                    aria-label={`${slice.label}: ${format(slice.amountMinor)}, ${formatShare(
                      slice.share,
                    )} of ${totalLabel.toLowerCase()}, ${slice.count} ${countNoun}${slice.count === 1 ? "" : "s"}`}
                    className={`flex w-full flex-col gap-1.5 text-left outline-offset-2 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink ${
                      dimmed ? "opacity-45" : "opacity-100"
                    }`}
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          aria-hidden
                          className="h-2.5 w-2.5 flex-shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        <span className="truncate text-[12px] font-bold">{slice.label}</span>
                      </span>
                      <span className="flex flex-shrink-0 items-baseline gap-2">
                        <span className="text-[12px] font-bold tabular-nums">
                          {format(slice.amountMinor)}
                        </span>
                        <span className="text-[10.5px] tabular-nums text-mute">
                          {formatShare(slice.share)}
                        </span>
                      </span>
                    </span>
                    {asDonut ? null : (
                      <span aria-hidden className="block h-2.5 w-full bg-sand">
                        <span
                          className="block h-full transition-[width] duration-300"
                          style={{
                            width: `${Math.max(slice.share * 100, slice.amountMinor > 0 ? 2 : 0)}%`,
                            backgroundColor: color,
                            borderTopRightRadius: 4,
                            borderBottomRightRadius: 4,
                          }}
                        />
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}

const DONUT_SIZE = 176;
const RING = 26;
/** Degrees of surface left between arcs — the 2px-gap rule expressed in the
 * only unit a ring has. */
const GAP_DEGREES = 1.6;

function Donut({
  slices,
  total,
  formatValue,
  totalLabel,
  activeKey,
  onActiveKey,
}: {
  slices: BreakdownSlice[];
  total: number;
  formatValue: (value: number) => string;
  totalLabel: string;
  activeKey: string | null;
  onActiveKey: (key: string | null) => void;
}) {
  const center = DONUT_SIZE / 2;
  const outer = center - 6;
  const inner = outer - RING;
  const active = slices.find((s) => s.key === activeKey) ?? null;

  // Each arc's start angle is the sum of everything before it — computed as
  // a pure prefix sum rather than a counter mutated inside `map`, which is a
  // reassignment during render and can produce a different ring on re-render.
  const arcs = slices.map((slice, index) => {
    const precedingShare = slices
      .slice(0, index)
      .reduce((sum, s) => sum + s.amountMinor, 0);
    return {
      slice,
      index,
      start: -90 + (precedingShare / total) * 360,
      sweep: (slice.amountMinor / total) * 360,
    };
  });

  return (
    <div className="relative flex-shrink-0 self-center">
      <svg
        width={DONUT_SIZE}
        height={DONUT_SIZE}
        role="img"
        aria-label={`${totalLabel}: ${formatValue(total)} split across ${
          slices.length
        } categories. The list beside this ring gives each amount and share.`}
      >
        {arcs.map(({ slice, index, start, sweep }) => {
          if (sweep <= 0) return null;
          const gap = sweep > GAP_DEGREES * 2 ? GAP_DEGREES : 0;
          const isActive = activeKey === slice.key;
          const dimmed = activeKey !== null && !isActive;
          return (
            <path
              key={slice.key}
              d={arcPath(
                center,
                center,
                // The active arc thickens outward rather than detaching from
                // the ring: the reader sees it respond without the geometry
                // moving, so no value appears to change.
                isActive ? outer + 3 : outer,
                isActive ? inner - 1 : inner,
                start + gap / 2,
                start + sweep - gap / 2,
              )}
              fill={seriesColor(index)}
              opacity={dimmed ? 0.4 : 1}
              stroke={CHART_SURFACE}
              strokeWidth={1}
              onPointerEnter={() => onActiveKey(slice.key)}
              onPointerDown={() => onActiveKey(slice.key)}
              onPointerLeave={() => onActiveKey(null)}
              className="cursor-pointer transition-opacity"
              aria-hidden
            />
          );
        })}
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 px-8 text-center">
        <span className="text-[8.5px] font-bold uppercase leading-tight tracking-[0.1em] text-mute">
          {active ? active.label : totalLabel}
        </span>
        <span className="font-display text-[15px] tracking-[-0.025em]">
          {formatValue(active ? active.amountMinor : total)}
        </span>
        {active ? (
          <span className="text-[10px] tabular-nums text-mute">{formatShare(active.share)}</span>
        ) : null}
      </div>
    </div>
  );
}

function polar(cx: number, cy: number, radius: number, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  return { x: cx + radius * Math.cos(radians), y: cy + radius * Math.sin(radians) };
}

function arcPath(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  startDeg: number,
  endDeg: number,
): string {
  // A full ring cannot be expressed as a single arc (start and end land on
  // the same point), so a lone 100% slice is drawn a hair short of closed.
  const sweep = Math.min(endDeg - startDeg, 359.99);
  const end = startDeg + sweep;
  const largeArc = sweep > 180 ? 1 : 0;
  const o1 = polar(cx, cy, outer, startDeg);
  const o2 = polar(cx, cy, outer, end);
  const i2 = polar(cx, cy, inner, end);
  const i1 = polar(cx, cy, inner, startDeg);
  return [
    `M ${o1.x} ${o1.y}`,
    `A ${outer} ${outer} 0 ${largeArc} 1 ${o2.x} ${o2.y}`,
    `L ${i2.x} ${i2.y}`,
    `A ${inner} ${inner} 0 ${largeArc} 0 ${i1.x} ${i1.y}`,
    "Z",
  ].join(" ");
}

/**
 * Grouped columns for payment status — how many transactions landed in each
 * state, and what they were worth.
 *
 * Status is a reserved colour role, so these do not borrow categorical
 * slots; every column also carries its written label and count, because a
 * state must never be communicated by colour alone.
 */
export function StatusColumns({
  statuses,
  currency,
  emptyMessage,
}: {
  statuses: (BreakdownSlice & { countsAsRevenue: boolean; description: string })[];
  currency: string;
  emptyMessage: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(containerRef);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const maxCount = Math.max(1, ...statuses.map((s) => s.count));

  return (
    <ChartCard
      eyebrow="Transactions"
      title="Payments by status"
      description="Every payment recorded in this period, whichever state it ended in. Only succeeded payments count toward revenue."
      tableCaption="Payment count and value for each status"
      tableHead={["Status", "Payments", "Value", "Counts as revenue"]}
      tableRows={statuses.map((s) => [
        s.label,
        s.count,
        formatMinor(s.amountMinor, currency),
        s.countsAsRevenue ? "Yes" : "No",
      ])}
    >
      {statuses.length === 0 ? (
        <p className="py-6 text-center text-[11.5px] text-mute">{emptyMessage}</p>
      ) : (
        <div ref={containerRef} className="flex items-end gap-2.5" style={{ minHeight: 150 }}>
          {statuses.map((status) => {
            const height = Math.round((status.count / maxCount) * 96);
            const dimmed = activeKey !== null && activeKey !== status.key;
            return (
              <button
                key={status.key}
                type="button"
                onMouseEnter={() => setActiveKey(status.key)}
                onMouseLeave={() => setActiveKey(null)}
                onFocus={() => setActiveKey(status.key)}
                onBlur={() => setActiveKey(null)}
                onClick={() => setActiveKey(activeKey === status.key ? null : status.key)}
                aria-pressed={activeKey === status.key}
                aria-label={`${status.label}: ${status.count} payment${
                  status.count === 1 ? "" : "s"
                } worth ${formatMinor(status.amountMinor, currency)}. ${status.description}.`}
                className={`flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5 outline-offset-2 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink ${
                  dimmed ? "opacity-45" : "opacity-100"
                }`}
              >
                <span className="text-[12px] font-bold tabular-nums">{status.count}</span>
                <span
                  aria-hidden
                  className="w-full max-w-[24px] transition-[height] duration-300"
                  style={{
                    height: Math.max(height, 4),
                    backgroundColor: STATUS_COLOR[status.key] ?? "#8a7e73",
                    borderTopLeftRadius: 4,
                    borderTopRightRadius: 4,
                  }}
                />
                <span className="w-full truncate text-center text-[9.5px] font-bold uppercase tracking-[0.06em] text-mute">
                  {status.label}
                </span>
                <span className="w-full truncate text-center text-[10px] tabular-nums text-mute2">
                  {width > 260 ? formatMinor(status.amountMinor, currency) : null}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </ChartCard>
  );
}

