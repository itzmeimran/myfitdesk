"use client";

import { useRef } from "react";
import Link from "next/link";
import { PendingLink } from "@/components/NavigationPending";

/**
 * The full-bleed dark "switch screens" nav bar — WhatsApp's 5-tab strip and
 * Financial Reports' report row both render through this, so the two can
 * never visually drift apart again (they used to be two independent
 * implementations with slightly different padding/type-size, which is
 * exactly the kind of divergence this component exists to close).
 *
 * Every cell is an equal fraction of the bar's full width (CSS grid with a
 * `repeat(tabs.length, minmax(0, 1fr))` template — Tailwind has no
 * arbitrary-count `grid-cols-N` utility, so the column count is set inline),
 * and its label is centered both horizontally and vertically. A longer or
 * variable label just wraps onto a second line at a narrow cell width
 * (plain text reflow, deliberately not `line-clamp-N` — see the inline
 * comment below on why) rather than shrinking the row to content width or
 * letting it scroll sideways — a full-width, evenly-divided bar is the
 * point, and every label in this app's two callers (WhatsApp's fixed 5
 * tabs, Financial Reports' catalog-defined report names) is short enough
 * to never need more than two lines at these column widths.
 * `singleLine` keeps WhatsApp labels whole and lets the strip scroll when
 * browser zoom or a narrow viewport requires more room.
 *
 * Each caller still owns its own outer negative-margin "cancel the page's
 * padding" classes via `className`, since sibling pages don't share the same
 * container padding — see WhatsAppTabs/ReportTabs for the exact values.
 *
 * **The nav is deliberately `width: auto`, never `w-full`.** `w-full` (100%)
 * resolves against the *padded* parent's content-box width, while a negative
 * margin only shifts the box's position — the two don't combine to reach the
 * parent's true padding-box edges, they under-shoot by exactly the parent's
 * own padding on whichever side depends on it. Concretely, `w-full` +
 * `md:-mx-8` inside a `md:px-8` parent produced a box flush on the left
 * (position moves) but 64px short on the right (width doesn't) — the tab bar
 * looked shifted to one side rather than centered/full-bleed. Leaving width
 * as `auto` uses the CSS "auto width fills available space" rule instead,
 * where negative margins on *both* sides correctly expand the box by the
 * cancelled padding on each side symmetrically. If you add outer padding
 * back on this element for any reason, keep it off the side(s) that also
 * carry a breakout margin — mixing padding and margin for the same edge
 * reintroduces this exact asymmetry (padding shrinks the auto-computed
 * width, but only the margin moves where the edge sits).
 */
export function NavTabs({
  tabs,
  ariaLabel,
  className = "",
  singleLine = false,
}: {
  tabs: { id: string; label: string; href: string; active: boolean; pending: boolean }[];
  ariaLabel: string;
  className?: string;
  singleLine?: boolean;
}) {
  return (
    <nav
      className={`sticky top-0 z-10 grid self-stretch bg-ink ${singleLine ? "overflow-x-auto" : ""} ${className}`}
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(${singleLine ? "max-content" : "0"}, 1fr))` }}
      aria-label={ariaLabel}
    >
      {tabs.map((tab) => {
        const underlined = tab.pending || tab.active;
        // Loading is communicated by dimming the label, not an icon — the
        // same "the figure stays on screen but fades under its own
        // aria-busy state" convention this app already uses for a period/
        // filter change (see PeriodSelector), rather than a spinner glyph.
        // The underline/fill itself already moves the instant the tab is
        // clicked, so this dim is only ever a few hundred ms of "still on
        // its way" before the real content swaps in.
        const loading = tab.pending && !tab.active;
        return (
          <PendingLink
            key={tab.id}
            href={tab.href}
            scroll={false}
            aria-current={tab.active ? "page" : undefined}
            aria-busy={loading || undefined}
            // `flex-col` (not `row`) even with a single child now that the
            // spinner is gone: a flex-row child sizes to its own content
            // (fit-content), which gives the label no definite width to
            // wrap against, so it silently overflows instead of wrapping.
            // A flex-column child is stretched to the parent's full
            // cross-axis (width) by default, giving it a real width to
            // wrap two lines within.
            className={`flex min-w-0 flex-col items-center justify-center border-b-[3px] ${singleLine ? "min-h-[44px] px-0" : "px-1"} py-2.5 text-center text-[10.5px] leading-tight font-bold transition-colors md:border-b-[4px] md:px-2 md:py-3.5 md:text-[13px] ${
              underlined ? "border-hi bg-inkline/50 text-paper" : "border-transparent text-mute3 hover:text-paper"
            }`}
          >
            {/* Plain wrapping text, deliberately not `line-clamp-N`:
                `line-clamp` sets `display: -webkit-box`, which this
                environment's Chromium silently fails to apply (computed
                style read back as `flow-root`, dropping the clamp
                entirely and truncating mid-word with no ellipsis) —
                reproduced independent of flex/grid item "blockification",
                so it isn't fixable by changing what the span's parent is.
                Every label here is short and known in advance (WhatsApp's
                fixed 5 tabs, Financial Reports' catalog-defined report
                names), and none wraps past 2 lines at these cell widths,
                so an unclamped wrap reaches the same visual result without
                depending on a display mode this environment mishandles. */}
            {/* `break-words`: a single-word label ("Automations") that
                doesn't fit a narrow cell has no space to wrap at, so
                normal word-wrap rules leave it overflowing straight into
                the neighbouring cell instead of onto a second line —
                `overflow-wrap: break-word` gives it permission to break
                mid-word as the fallback when that's the only way it fits. */}
            <span className={`block w-full ${singleLine ? "whitespace-nowrap tracking-[-0.05px]" : "break-words"} transition-opacity ${loading ? "opacity-55" : "opacity-100"}`}>
              {tab.label}
            </span>
          </PendingLink>
        );
      })}
    </nav>
  );
}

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
