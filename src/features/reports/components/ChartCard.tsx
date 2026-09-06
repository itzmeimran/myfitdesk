"use client";

import { useId } from "react";

/**
 * The frame every chart on this page sits in: an eyebrow, a title, an
 * optional control slot, the plot, and a collapsed **table view** of the
 * same numbers.
 *
 * The table is not a nicety. Two rules depend on it: a tooltip may enhance
 * but never gate a value, and one palette slot is shipped below 3:1 against
 * the surface on the explicit condition that its values stay reachable
 * without colour. Every chart here therefore renders its own rows through
 * this component — if a chart has no table, it is not finished.
 */
export function ChartCard({
  eyebrow,
  title,
  description,
  controls,
  children,
  tableCaption,
  tableHead,
  tableRows,
  footnote,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  controls?: React.ReactNode;
  children: React.ReactNode;
  tableCaption: string;
  tableHead: string[];
  tableRows: (string | number)[][];
  footnote?: string;
}) {
  const tableId = useId();

  return (
    <section className="flex flex-col gap-3 border-[1.5px] border-line bg-paper p-3.5 md:p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[9px] font-bold uppercase tracking-[0.13em] text-mute">
            {eyebrow}
          </span>
          <h2 className="font-display text-[15px] tracking-[-0.02em]">{title}</h2>
          {description ? <p className="text-[11px] leading-relaxed text-mute">{description}</p> : null}
        </div>
        {controls ? <div className="flex flex-shrink-0 items-center gap-1.5">{controls}</div> : null}
      </div>

      {children}

      {footnote ? <p className="text-[10.5px] leading-relaxed text-mute2">{footnote}</p> : null}

      <details className="group border-t border-line pt-2.5">
        <summary className="cursor-pointer list-none text-[10px] font-bold uppercase tracking-[0.12em] text-mute outline-offset-2 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink">
          View as table
        </summary>
        <div className="mt-2.5 overflow-x-auto">
          <table id={tableId} className="w-full min-w-[320px] border-collapse text-[11.5px]">
            <caption className="sr-only">{tableCaption}</caption>
            <thead>
              <tr>
                {tableHead.map((heading, i) => (
                  <th
                    key={heading}
                    scope="col"
                    className={`border-b border-line py-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute ${
                      i === 0 ? "text-left" : "text-right"
                    }`}
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className={`border-b border-line/60 py-1.5 ${
                        cellIndex === 0
                          ? "text-left"
                          : "text-right tabular-nums"
                      }`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

/** Legend row — always rendered for two or more series, so identity is
 * never carried by colour alone. `line` keys a stroked series, `rect` an
 * area or bar, mirroring the mark it stands for. */
export function ChartLegend({
  items,
  activeKey,
  onFocusKey,
}: {
  items: { key: string; label: string; color: string; shape?: "rect" | "line"; dashed?: boolean }[];
  activeKey?: string | null;
  onFocusKey?: (key: string | null) => void;
}) {
  const interactive = typeof onFocusKey === "function";

  return (
    <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
      {items.map((item) => {
        const dimmed = activeKey != null && activeKey !== item.key;
        const content = (
          <>
            {item.shape === "line" ? (
              <span
                aria-hidden
                className="h-0 w-3.5 flex-shrink-0 border-t-2"
                style={{
                  borderColor: item.color,
                  borderTopStyle: item.dashed ? "dashed" : "solid",
                }}
              />
            ) : (
              <span
                aria-hidden
                className="h-2.5 w-2.5 flex-shrink-0"
                style={{ backgroundColor: item.color }}
              />
            )}
            <span className="text-[10.5px] text-mute">{item.label}</span>
          </>
        );

        return (
          <li key={item.key} className={dimmed ? "opacity-45 transition-opacity" : "transition-opacity"}>
            {interactive ? (
              <button
                type="button"
                onMouseEnter={() => onFocusKey?.(item.key)}
                onMouseLeave={() => onFocusKey?.(null)}
                onFocus={() => onFocusKey?.(item.key)}
                onBlur={() => onFocusKey?.(null)}
                onClick={() => onFocusKey?.(activeKey === item.key ? null : item.key)}
                aria-pressed={activeKey === item.key}
                className="flex items-center gap-1.5 outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
              >
                {content}
              </button>
            ) : (
              <span className="flex items-center gap-1.5">{content}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
