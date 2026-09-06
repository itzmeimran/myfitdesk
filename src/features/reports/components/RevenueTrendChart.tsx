"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { formatMinor } from "@/core/money/format";
import { CATEGORICAL, CHART_AXIS_TEXT, CHART_GRID, CHART_REFERENCE, CHART_SURFACE } from "../chart-theme";
import { formatCompactMinor } from "../format";
import { axisLabelIndices } from "../axis";
import type { TrendPoint } from "../types";
import { ChartCard, ChartLegend } from "./ChartCard";
import { useElementWidth } from "./use-element-width";

type Metric = "revenue" | "transactions";

const HEIGHT = 220;
const PAD = { top: 12, right: 12, bottom: 26, left: 46 };

/**
 * Revenue (or transaction count) over the selected period, against the same
 * stretch of the previous one.
 *
 * One y-axis, always. The metric toggle switches *which* measure is plotted
 * rather than adding a second scale — a dual-axis chart invents a
 * correlation between two differently-scaled measures, and money and
 * transaction counts are exactly that pair. The previous period is drawn as
 * a dashed reference line in a neutral tone rather than a second identity
 * hue: it is the same measure at a different time, not another series.
 *
 * Interaction is one model served three ways. A pointer anywhere in the plot
 * snaps the crosshair to the nearest bucket (readers aim at a date, never at
 * a 2px line, and a finger certainly does not); `Tab` focuses the plot and
 * the arrow keys walk the same buckets; and the collapsed table below
 * carries every value with no interaction at all. The tooltip enhances, it
 * never gates.
 */
export function RevenueTrendChart({
  points,
  currency,
  periodLabel,
  previousLabel,
  granularity,
}: {
  points: TrendPoint[];
  currency: string;
  periodLabel: string;
  previousLabel: string;
  granularity: "day" | "week" | "month";
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(containerRef);
  const [metric, setMetric] = useState<Metric>("revenue");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const hasPrevious = points.some((p) => p.previousRevenueMinor !== null);
  const showPrevious = metric === "revenue" && hasPrevious;

  const values = useMemo(
    () => points.map((p) => (metric === "revenue" ? p.revenueMinor : p.transactions)),
    [points, metric],
  );
  const previousValues = useMemo(
    () => points.map((p) => p.previousRevenueMinor ?? 0),
    [points],
  );

  const max = useMemo(() => {
    const candidates = showPrevious ? [...values, ...previousValues] : values;
    return niceMax(Math.max(0, ...candidates));
  }, [values, previousValues, showPrevious]);

  const plotWidth = Math.max(0, width - PAD.left - PAD.right);
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;

  const xFor = useCallback(
    (index: number) =>
      PAD.left + (points.length <= 1 ? plotWidth / 2 : (plotWidth * index) / (points.length - 1)),
    [points.length, plotWidth],
  );
  const yFor = useCallback(
    (value: number) => PAD.top + plotHeight - (max === 0 ? 0 : (plotHeight * value) / max),
    [max, plotHeight],
  );

  const linePath = useMemo(() => buildPath(values, xFor, yFor), [values, xFor, yFor]);
  const areaPath = useMemo(() => {
    if (values.length === 0 || plotWidth <= 0) return "";
    const baseline = PAD.top + plotHeight;
    return `${buildPath(values, xFor, yFor)} L ${xFor(values.length - 1)} ${baseline} L ${xFor(0)} ${baseline} Z`;
  }, [values, xFor, yFor, plotWidth, plotHeight]);
  const previousPath = useMemo(
    () => (showPrevious ? buildPath(previousValues, xFor, yFor) : ""),
    [showPrevious, previousValues, xFor, yFor],
  );

  const formatValue = useCallback(
    (value: number) =>
      metric === "revenue"
        ? formatMinor(value, currency)
        : `${value} payment${value === 1 ? "" : "s"}`,
    [metric, currency],
  );

  const handlePointer = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      if (points.length === 0 || plotWidth <= 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const x = event.clientX - rect.left - PAD.left;
      const ratio = plotWidth === 0 ? 0 : x / plotWidth;
      const index = Math.round(ratio * (points.length - 1));
      setActiveIndex(Math.min(points.length - 1, Math.max(0, index)));
    },
    [points.length, plotWidth],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<SVGSVGElement>) => {
      if (points.length === 0) return;
      const current = activeIndex ?? 0;
      let next: number | null = null;
      if (event.key === "ArrowRight") next = Math.min(points.length - 1, current + 1);
      else if (event.key === "ArrowLeft") next = Math.max(0, current - 1);
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = points.length - 1;
      else if (event.key === "Escape") {
        setActiveIndex(null);
        return;
      }
      if (next !== null) {
        event.preventDefault();
        setActiveIndex(next);
      }
    },
    [activeIndex, points.length],
  );

  const active = activeIndex === null ? null : points[activeIndex];
  const activeValue = activeIndex === null ? null : values[activeIndex];

  const ticks = useMemo(() => tickValues(max), [max]);
  const labelIndices = useMemo(
    () => axisLabelIndices(points.length, labelInterval(points.length, width)),
    [points.length, width],
  );

  const readout =
    active && activeValue !== null
      ? `${active.fullLabel}: ${formatValue(activeValue)}${
          showPrevious && active.previousRevenueMinor !== null
            ? `; ${active.previousLabel ?? previousLabel}: ${formatMinor(active.previousRevenueMinor, currency)}`
            : ""
        }`
      : "";

  const emptyPlot = points.every((p) => p.revenueMinor === 0 && p.transactions === 0);

  return (
    <ChartCard
      eyebrow="Revenue trend"
      title={metric === "revenue" ? `Revenue across ${periodLabel}` : `Payments across ${periodLabel}`}
      description={
        granularity === "day"
          ? "One point per day, in your gym's timezone."
          : granularity === "week"
            ? "One point per week, in your gym's timezone."
            : "One point per month, in your gym's timezone."
      }
      controls={
        <div className="flex border-[1.5px] border-line" role="group" aria-label="Trend measure">
          {(["revenue", "transactions"] as Metric[]).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setMetric(option)}
              aria-pressed={metric === option}
              className={`min-h-[30px] px-2.5 text-[10px] font-bold uppercase tracking-[0.08em] transition-colors ${
                metric === option ? "bg-ink text-paper" : "text-mute hover:text-ink"
              }`}
            >
              {option === "revenue" ? "Revenue" : "Payments"}
            </button>
          ))}
        </div>
      }
      tableCaption={`${metric === "revenue" ? "Revenue" : "Payments"} for each period in ${periodLabel}`}
      tableHead={
        showPrevious
          ? ["Period", "Revenue", previousLabel, "Payments"]
          : ["Period", metric === "revenue" ? "Revenue" : "Payments", "Payments"]
      }
      tableRows={points.map((p) =>
        showPrevious
          ? [
              p.fullLabel,
              formatMinor(p.revenueMinor, currency),
              p.previousRevenueMinor === null ? "—" : formatMinor(p.previousRevenueMinor, currency),
              p.transactions,
            ]
          : [
              p.fullLabel,
              metric === "revenue" ? formatMinor(p.revenueMinor, currency) : p.transactions,
              p.transactions,
            ],
      )}
    >
      {showPrevious ? (
        <ChartLegend
          items={[
            { key: "current", label: periodLabel, color: CATEGORICAL[0], shape: "line" },
            { key: "previous", label: previousLabel, color: CHART_REFERENCE, shape: "line", dashed: true },
          ]}
        />
      ) : null}

      <div ref={containerRef} className="relative w-full">
        {width > 0 ? (
          <>
            <svg
              width={width}
              height={HEIGHT}
              role="img"
              tabIndex={0}
              aria-label={`${
                metric === "revenue" ? "Revenue" : "Payment count"
              } for ${periodLabel}. Use the left and right arrow keys to move between periods, or open the table below.`}
              onPointerMove={handlePointer}
              onPointerDown={handlePointer}
              onPointerLeave={() => setActiveIndex(null)}
              onKeyDown={handleKeyDown}
              onBlur={() => setActiveIndex(null)}
              className="touch-pan-y outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
            >
              {ticks.map((tick) => (
                <g key={tick}>
                  <line
                    x1={PAD.left}
                    x2={width - PAD.right}
                    y1={yFor(tick)}
                    y2={yFor(tick)}
                    stroke={CHART_GRID}
                    strokeWidth={1}
                  />
                  <text
                    x={PAD.left - 6}
                    y={yFor(tick) + 3}
                    textAnchor="end"
                    fontSize={9}
                    fill={CHART_AXIS_TEXT}
                  >
                    {metric === "revenue" ? formatCompactMinor(tick, currency) : tick}
                  </text>
                </g>
              ))}

              {points.map((p, index) =>
                labelIndices.has(index) ? (
                  <text
                    key={p.key}
                    x={xFor(index)}
                    y={HEIGHT - 8}
                    textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"}
                    fontSize={9}
                    fill={CHART_AXIS_TEXT}
                  >
                    {p.label}
                  </text>
                ) : null,
              )}

              {areaPath ? <path d={areaPath} fill={CATEGORICAL[0]} fillOpacity={0.1} /> : null}
              {previousPath ? (
                <path
                  d={previousPath}
                  fill="none"
                  stroke={CHART_REFERENCE}
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}
              {linePath ? (
                <path
                  d={linePath}
                  fill="none"
                  stroke={CATEGORICAL[0]}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {activeIndex !== null && activeValue !== null ? (
                <g>
                  <line
                    x1={xFor(activeIndex)}
                    x2={xFor(activeIndex)}
                    y1={PAD.top}
                    y2={PAD.top + plotHeight}
                    stroke={CHART_AXIS_TEXT}
                    strokeWidth={1}
                  />
                  {showPrevious && points[activeIndex].previousRevenueMinor !== null ? (
                    <circle
                      cx={xFor(activeIndex)}
                      cy={yFor(points[activeIndex].previousRevenueMinor as number)}
                      r={4}
                      fill={CHART_REFERENCE}
                      stroke={CHART_SURFACE}
                      strokeWidth={2}
                    />
                  ) : null}
                  <circle
                    cx={xFor(activeIndex)}
                    cy={yFor(activeValue)}
                    r={4.5}
                    fill={CATEGORICAL[0]}
                    stroke={CHART_SURFACE}
                    strokeWidth={2}
                  />
                </g>
              ) : null}
            </svg>

            {active && activeValue !== null ? (
              <div
                className="pointer-events-none absolute top-1 z-10 w-[168px] border-[1.5px] border-ink bg-paper px-2.5 py-2 shadow-sm"
                style={{
                  left: Math.min(Math.max(xFor(activeIndex as number) - 84, 0), Math.max(0, width - 168)),
                }}
              >
                <span className="block text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">
                  {active.fullLabel}
                </span>
                <span className="mt-1 block font-display text-[15px] tracking-[-0.02em]">
                  {formatValue(activeValue)}
                </span>
                {metric === "revenue" ? (
                  <span className="mt-0.5 block text-[10px] text-mute">
                    {active.transactions} payment{active.transactions === 1 ? "" : "s"}
                  </span>
                ) : null}
                {showPrevious && active.previousRevenueMinor !== null ? (
                  <span className="mt-1.5 flex items-center gap-1.5 border-t border-line pt-1.5 text-[10px] text-mute">
                    <span
                      aria-hidden
                      className="h-0 w-3 flex-shrink-0 border-t-2 border-dashed"
                      style={{ borderColor: CHART_REFERENCE }}
                    />
                    {formatMinor(active.previousRevenueMinor, currency)}
                  </span>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <div className="h-[220px]" />
        )}

        {/* Announced to screen readers as the keyboard selection moves, so a
            non-visual reader gets the same readout a pointer user sees. */}
        <p aria-live="polite" className="sr-only">
          {readout}
        </p>
      </div>

      {emptyPlot ? (
        <p className="text-[11px] text-mute">
          No payments were recorded in this period, so the line sits flat at zero.
        </p>
      ) : null}
    </ChartCard>
  );
}

function buildPath(
  values: number[],
  xFor: (index: number) => number,
  yFor: (value: number) => number,
): string {
  if (values.length === 0) return "";
  if (values.length === 1) {
    // A single bucket has no line to draw — a short flat segment keeps the
    // point visible rather than rendering nothing at all.
    return `M ${xFor(0) - 8} ${yFor(values[0])} L ${xFor(0) + 8} ${yFor(values[0])}`;
  }
  return values
    .map((value, index) => `${index === 0 ? "M" : "L"} ${xFor(index)} ${yFor(value)}`)
    .join(" ");
}

/** Rounds the axis top up to a clean number so ticks read 0 / 5,000 /
 * 10,000 rather than 0 / 4,317 / 8,634. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

function tickValues(max: number): number[] {
  const steps = 4;
  return Array.from({ length: steps + 1 }, (_, i) => Math.round((max * i) / steps));
}

/** Label density from the space actually available — a month of daily
 * buckets on a 340px phone gets every 5th label, not 30 overlapping ones. */
function labelInterval(count: number, width: number): number {
  if (count <= 1) return 1;
  const maxLabels = Math.max(2, Math.floor(width / 58));
  return Math.max(1, Math.ceil(count / maxLabels));
}
