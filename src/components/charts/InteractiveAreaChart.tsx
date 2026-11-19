"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type AreaChartPoint = {
  key: string;
  label: string;
  value: number;
};

type TouchGesture = {
  pointerId: number;
  startX: number;
  startY: number;
  startScrollLeft: number;
  moved: boolean;
  tracking: boolean;
};

export type InteractiveAreaChartProps = {
  points: AreaChartPoint[];
  ariaLabel: string;
  className?: string;
  heightClassName?: string;
  minPlotWidth?: number;
  initialIndex?: number;
  selectedIndex?: number | null;
  onSelectIndex?: (index: number | null) => void;
  xTickLabel?: (point: AreaChartPoint, index: number) => string | null;
  yTickLabel?: (value: number) => string;
  tooltipTitle?: (point: AreaChartPoint, index: number) => ReactNode;
  tooltipValue?: (point: AreaChartPoint, index: number) => ReactNode;
  lineColor?: string;
  emptyLabel?: string;
};

function nice(value: number) {
  if (value <= 1) return 1;
  const exponent = 10 ** Math.floor(Math.log10(value));
  for (const multiplier of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (multiplier * exponent >= value) return multiplier * exponent;
  }
  return 10 * exponent;
}

/** Catmull-Rom points converted to a smooth cubic Bézier path. */
function smooth(values: number[], y: (value: number) => number) {
  if (values.length === 1) return `M0 ${y(values[0]).toFixed(2)} L1000 ${y(values[0]).toFixed(2)}`;
  const last = values.length - 1;
  const points = values.map((value, index) => [(index / last) * 1000, y(value)] as const);
  const clamp = (value: number) => Math.max(0, Math.min(100, value)).toFixed(2);
  let path = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(2)}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[index - 1] ?? points[index];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[index + 2] ?? p2;
    path += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${clamp(p1[1] + (p2[1] - p0[1]) / 6)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${clamp(p2[1] - (p3[1] - p1[1]) / 6)} ${p2[0].toFixed(1)} ${p2[1].toFixed(2)}`;
  }
  return path;
}

export function InteractiveAreaChart({
  points,
  ariaLabel,
  className = "",
  heightClassName = "h-64",
  minPlotWidth = 640,
  initialIndex = 0,
  selectedIndex = null,
  onSelectIndex,
  xTickLabel = (point) => point.label,
  yTickLabel = (value) => String(Number.isInteger(value) ? value : Number(value.toFixed(1))),
  tooltipTitle = (point) => point.label,
  tooltipValue = (point) => point.value,
  lineColor = "#1b1512",
  emptyLabel = "No data in this period",
}: InteractiveAreaChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [trackedIndex, setTrackedIndex] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gesture = useRef<TouchGesture | null>(null);
  const gradientId = `area-chart-${useId().replace(/\W/g, "")}`;

  useEffect(() => () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
  }, []);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || points.length < 2) return;
    const index = selectedIndex ?? initialIndex;
    const pointLeft = (Math.max(0, Math.min(points.length - 1, index)) / (points.length - 1)) * scroller.scrollWidth;
    scroller.scrollTo({ left: pointLeft - scroller.clientWidth / 2, behavior: "instant" });
  }, [initialIndex, points.length, selectedIndex]);

  if (points.length === 0) {
    return <div className={`flex items-center justify-center text-xs text-mute ${heightClassName} ${className}`}>{emptyLabel}</div>;
  }

  const values = points.map((point) => point.value);
  const maximum = nice(Math.max(1, ...values) * 1.08);
  const y = (value: number) => 100 - (value / maximum) * 100;
  const x = (index: number) => points.length === 1 ? 50 : (index / (points.length - 1)) * 100;
  const line = smooth(values, y);
  const area = `${line} L1000 100 L0 100 Z`;
  const activeIndex = hoveredIndex ?? trackedIndex ?? selectedIndex;
  const active = activeIndex === null ? null : points[activeIndex];
  const yTicks = [maximum, maximum / 2, 0];
  const empty = values.every((value) => value === 0);

  function clearLongPress() {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  }

  function indexAt(clientX: number, element: HTMLDivElement) {
    const bounds = element.getBoundingClientRect();
    return Math.max(0, Math.min(points.length - 1, Math.round(((clientX - bounds.left) / bounds.width) * (points.length - 1))));
  }

  function select(index: number) {
    onSelectIndex?.(selectedIndex === index ? null : index);
  }

  return (
    <div className={`relative flex min-w-0 ${heightClassName} ${className}`}>
      <div aria-hidden className="relative z-[4] w-7 flex-none bg-paper sm:w-9">
        <div className="absolute inset-x-0 bottom-7 top-14">
          {yTicks.map((tick, index) => (
            <span key={`${tick}:${index}`} className="absolute right-1 -translate-y-1/2 text-[9px] tabular-nums text-mute2 sm:text-[10.5px]" style={{ top: `${y(tick)}%` }}>
              {yTickLabel(tick)}
            </span>
          ))}
        </div>
      </div>

      <div ref={scrollRef} className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-x-contain">
        <div className="box-border h-full pb-7 pt-14" style={{ minWidth: minPlotWidth }}>
          <div className="relative h-full w-full select-none border-b border-ink">
            {points.map((point, index) => {
              const label = xTickLabel(point, index);
              return label ? <span key={point.key} className={`pointer-events-none absolute whitespace-nowrap text-[8px] text-mute2 sm:text-[10px] ${index === 0 ? "" : index === points.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${x(index)}%`, top: "calc(100% + 9px)" }}>{label}</span> : null;
            })}

            <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden className="interactive-area-chart-reveal pointer-events-none absolute inset-0 h-full w-full overflow-visible">
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor={lineColor} stopOpacity="0.16" />
                  <stop offset="1" stopColor={lineColor} stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={area} fill={`url(#${gradientId})`} />
              <path d={line} fill="none" stroke={lineColor} strokeWidth={2.25} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
            </svg>

            {empty ? <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] text-mute">{emptyLabel}</span> : null}

            {active && activeIndex !== null ? <>
              <span aria-hidden className="pointer-events-none absolute inset-y-0 z-[1] w-0 border-l border-mute3" style={{ left: `${x(activeIndex)}%` }} />
              <span aria-hidden className="pointer-events-none absolute z-[2] h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 shadow-[0_0_0_2px_var(--paper)]" style={{ left: `${x(activeIndex)}%`, top: `${y(active.value)}%`, background: lineColor }} />
              <div role="status" className="pointer-events-none absolute top-0 z-[3] w-max bg-ink px-3 py-2 text-paper shadow-lg" style={{ left: `${x(activeIndex)}%`, transform: `translate(${activeIndex < 3 ? "0" : activeIndex > points.length - 4 ? "-100%" : "-50%"}, calc(-100% - 8px))` }}>
                <p className="text-[10px] font-bold text-hi">{tooltipTitle(active, activeIndex)}</p>
                <div className="mt-0.5 text-[11px]">{tooltipValue(active, activeIndex)}</div>
              </div>
            </> : null}

            {selectedIndex !== null ? <span aria-hidden className="pointer-events-none absolute bottom-0 z-[2] h-1.5 w-1.5 -translate-x-1/2 translate-y-1/2 bg-rust" style={{ left: `${x(selectedIndex)}%` }} /> : null}

            <div
              tabIndex={0}
              role="group"
              aria-label={ariaLabel}
              onPointerMove={(event) => {
                const index = indexAt(event.clientX, event.currentTarget);
                if (event.pointerType === "mouse") {
                  setHoveredIndex(index);
                  return;
                }
                const current = gesture.current;
                if (!current || current.pointerId !== event.pointerId) return;
                if (current.tracking) {
                  event.preventDefault();
                  setTrackedIndex(index);
                  return;
                }
                const deltaX = event.clientX - current.startX;
                const deltaY = event.clientY - current.startY;
                if (Math.abs(deltaY) > 8 && Math.abs(deltaY) > Math.abs(deltaX)) {
                  current.moved = true;
                  clearLongPress();
                  return;
                }
                if (Math.abs(deltaX) > 6) {
                  current.moved = true;
                  clearLongPress();
                  if (scrollRef.current) scrollRef.current.scrollLeft = current.startScrollLeft - deltaX;
                }
              }}
              onPointerDown={(event) => {
                if (event.pointerType === "mouse") return;
                clearLongPress();
                gesture.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  startY: event.clientY,
                  startScrollLeft: scrollRef.current?.scrollLeft ?? 0,
                  moved: false,
                  tracking: false,
                };
                const element = event.currentTarget;
                longPressTimer.current = setTimeout(() => {
                  const current = gesture.current;
                  if (!current || current.pointerId !== event.pointerId || current.moved) return;
                  current.tracking = true;
                  setTrackedIndex(indexAt(current.startX, element));
                  element.setPointerCapture?.(event.pointerId);
                }, 420);
              }}
              onPointerUp={(event) => {
                if (event.pointerType === "mouse") {
                  select(indexAt(event.clientX, event.currentTarget));
                  return;
                }
                clearLongPress();
                const current = gesture.current;
                if (!current || current.pointerId !== event.pointerId) return;
                if (!current.tracking && !current.moved) {
                  const index = indexAt(event.clientX, event.currentTarget);
                  if (trackedIndex !== null) setTrackedIndex(null);
                  else if (onSelectIndex) select(index);
                  else setTrackedIndex(index);
                }
                gesture.current = null;
              }}
              onPointerCancel={() => { clearLongPress(); gesture.current = null; }}
              onPointerLeave={(event) => { if (event.pointerType === "mouse") setHoveredIndex(null); }}
              onBlur={() => setHoveredIndex(null)}
              onKeyDown={(event) => {
                if (event.key === "Escape") { setHoveredIndex(null); setTrackedIndex(null); return; }
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  if (activeIndex !== null) select(activeIndex);
                  return;
                }
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const current = activeIndex ?? (event.key === "ArrowLeft" ? points.length : -1);
                setHoveredIndex(Math.max(0, Math.min(points.length - 1, current + (event.key === "ArrowRight" ? 1 : -1))));
              }}
              className="absolute inset-0 cursor-crosshair outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rust"
              style={{ touchAction: "pan-y" }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
