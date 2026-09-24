"use client";

import { useRef } from "react";
import Link from "next/link";

/**
 * The one shared "filter tabs" primitive — a bordered segmented control with
 * a filled active cell, an optional count badge, keyboard roving-tabindex
 * navigation (Left/Right/Home/End), and a single `focus-visible` treatment.
 *
 * Before this, the same idea existed three ways with three different looks:
 * an underlined accent chip with a count pill (Inventory), a filled
 * `bg-ink` segmented row (Leads), and a plain bordered chip list with no
 * shared spacing/typography (WhatsApp Message History). This is the one
 * shape all three now use — it does not replace `PendingLink`-based
 * *navigation* tabs (`WhatsAppTabs`/`ReportTabs`), which are a genuinely
 * different pattern (full-bleed dark bar, real route change, `?branch=`
 * carried forward) and were already consistent with each other.
 *
 * Two modes, chosen by which prop is passed:
 * - `onChange` — client-side filtering of data already on screen (no
 *   navigation, no loading state needed).
 * - `hrefFor` — the active filter lives in the URL (`?status=`), so each
 *   tab renders as a real `<Link>` and a server round trip decides the
 *   result — used wherever the filtered list can be large enough that a
 *   client-side slice would be wrong (e.g. a capped/paginated query).
 */
export function FilterTabs<T extends string>({
  items,
  value,
  onChange,
  hrefFor,
  ariaLabel,
  panelId,
  className = "",
}: {
  items: { value: T; label: string; count?: number }[];
  value: T;
  onChange?: (value: T) => void;
  hrefFor?: (value: T) => string;
  ariaLabel: string;
  /** `aria-controls` target — the filtered content below the tab row. */
  panelId?: string;
  className?: string;
}) {
  const refs = useRef<(HTMLElement | null)[]>([]);

  function focusIndex(i: number) {
    const el = refs.current[(i + items.length) % items.length];
    el?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent, i: number) {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      focusIndex(i + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusIndex(i - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      focusIndex(items.length - 1);
    }
  }

  const itemClass = (selected: boolean) =>
    `-ml-[1.5px] flex min-h-[38px] flex-1 flex-shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border-l-[1.5px] border-line px-3 text-[11px] font-bold uppercase tracking-[0.04em] outline-none transition-colors first:ml-0 focus-visible:relative focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink ${
      selected ? "bg-ink text-paper" : "text-mute hover:bg-sand hover:text-ink"
    }`;

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex overflow-x-auto border-[1.5px] border-line ${className}`}
    >
      {items.map((item, i) => {
        const selected = item.value === value;
        const content = (
          <>
            <span className="truncate">{item.label}</span>
            {item.count !== undefined ? (
              <span className={selected ? "text-paper/70" : "text-mute2"}>{item.count}</span>
            ) : null}
          </>
        );

        if (hrefFor) {
          return (
            <Link
              key={item.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              href={hrefFor(item.value)}
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => handleKeyDown(e, i)}
              className={itemClass(selected)}
            >
              {content}
            </Link>
          );
        }

        return (
          <button
            key={item.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onKeyDown={(e) => handleKeyDown(e, i)}
            onClick={() => onChange?.(item.value)}
            className={itemClass(selected)}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
