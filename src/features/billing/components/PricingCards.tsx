"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { formatMinorTrimmed } from "@/core/money/format";

/**
 * The shared pricing-card system behind both subscription pickers —
 * PackagePicker (the fixed Starter/Growth/Pro catalogue) and PlanPicker (the
 * admin-defined dynamic plans). Both screens showed the same card built
 * twice, which is exactly how two renderings of one thing drift apart; the
 * card, its period tabs and its grid live here once and each picker only
 * maps its own row shape into `PricingCardData`.
 *
 * The billing-period tabs live INSIDE each card and the card leads with the
 * billed total (design "2a — toggle inside, total first"). The selected
 * period is still shared state owned by the picker, so choosing "Quarterly"
 * on one card switches every card in step.
 *
 * The grid layout is driven by HOW MANY cards there are, which is the whole
 * point: the catalogue genuinely varies between one, two and three-or-more
 * packages (an admin can publish or archive a plan at any time), and a fixed
 * three-column grid left a visibly empty third column whenever fewer than
 * three were active. See `pricingGridClass`.
 */

/** One billing period of one package — everything the card shows once that
 * period's tab is selected. */
export type PricingOption = {
  /** The period key the shared tabs switch on ("monthly", "Quarterly", …). */
  value: string;
  /** The tab label. */
  label: string;
  /** Already formatted for display — always the amount billed for the whole
   * term (never a per-month conversion), so the big number on the card always
   * matches what checkout actually charges. */
  priceLabel: string;
  /** The pre-discount price for the same term, struck through. */
  strikePriceLabel?: string | null;
  /** "18% OFF" — top-right of the card. */
  badgeLabel?: string | null;
  /** "₹491/mo · billed every 6 months". */
  breakdownLabel: string;
  /** "You save ₹647 vs monthly" — only when the saving is real. */
  savingsLabel?: string | null;
  isCurrent: boolean;
  isUpcoming?: boolean;
  /** The checkout button. A node rather than a render-prop because both
   * callers are themselves Client Components (a function crossing the RSC
   * boundary is what broke this page once already — see PackagePicker). */
  action: ReactNode;
};

export type PricingCardData = {
  /** React key — the card's identity across a period change. */
  key: string;
  name: string;
  description: string | null;
  features: string[];
  isFeatured: boolean;
  /** One entry per billing period this package is sold for. */
  options: PricingOption[];
};

/**
 * Works out what the price block of one billing period shows.
 *
 * The big number is always the real billed total. Under it sits the
 * per-month equivalent and how often it is billed. When `regularTotalMinor`
 * (what the same term would cost at the regular monthly rate) is genuinely
 * higher, the regular total is struck through, a percentage badge is produced
 * and the rupee saving is spelled out; pass `null` when there is nothing to
 * compare against and all three are simply omitted — a saving is never
 * invented.
 *
 * Both callers key "is this longer than a month" off `durationDays`, not the
 * billing-period label — a dynamic plan's label is admin-typed free text,
 * while `durationDays` is what every other piece of period math in this app
 * already keys off (30/90/180/365).
 */
export function derivePriceDisplay({
  effectiveTotalMinor,
  regularTotalMinor,
  durationDays,
  currency,
  fallbackPeriodLabel,
}: {
  effectiveTotalMinor: number;
  regularTotalMinor: number | null;
  durationDays: number;
  currency: string;
  /** Shown as "per {this}" when there is nothing to convert (a one-month term). */
  fallbackPeriodLabel: string;
}): {
  priceLabel: string;
  strikePriceLabel: string | null;
  badgeLabel: string | null;
  breakdownLabel: string;
  savingsLabel: string | null;
} {
  const priceLabel = formatMinorTrimmed(effectiveTotalMinor, currency);
  const months = durationDays > 0 ? Math.round(durationDays / 30) : 1;

  let breakdownLabel: string;
  if (months <= 1) {
    breakdownLabel = `per ${fallbackPeriodLabel} · ${durationDays} days`;
  } else {
    const monthly = formatMinorTrimmed(Math.round(effectiveTotalMinor / months), currency);
    const billed = months === 12 ? "billed yearly" : `billed every ${months} months`;
    breakdownLabel = `${monthly}/mo · ${billed}`;
  }

  let strikePriceLabel: string | null = null;
  let badgeLabel: string | null = null;
  let savingsLabel: string | null = null;
  if (regularTotalMinor != null && regularTotalMinor > effectiveTotalMinor) {
    const savedMinor = regularTotalMinor - effectiveTotalMinor;
    const percent = Math.round((savedMinor / regularTotalMinor) * 100);
    strikePriceLabel = formatMinorTrimmed(regularTotalMinor, currency);
    if (percent >= 1) badgeLabel = `${percent}% OFF`;
    savingsLabel = `You save ${formatMinorTrimmed(savedMinor, currency)} ${months > 1 ? "vs monthly" : "with this offer"}`;
  }

  return { priceLabel, strikePriceLabel, badgeLabel, breakdownLabel, savingsLabel };
}

/**
 * Column count as a function of how many packages are actually on offer.
 *
 * One card is centred at a readable width instead of stretching the full
 * content column; two share a capped row so neither becomes a billboard;
 * three go one-per-column only once there is room for three to stay legible;
 * four settle into a 2x2; five or more wrap at three. Nothing ever goes
 * four-across: the dashboard content column is capped at 896px with a 240px
 * sidebar beside it, so a fourth column puts each card at ~196px, which was
 * measured breaking a price across two lines (₹1,499.0 / 0). A large
 * catalogue grows downwards instead of shrinking each card past legible.
 */
export function pricingGridClass(count: number): string {
  const base = "grid w-full items-stretch gap-3 sm:gap-4";
  if (count <= 1) return "mx-auto w-full max-w-md";
  if (count === 2) return `${base} mx-auto max-w-3xl sm:grid-cols-2`;
  if (count === 4) return `${base} mx-auto max-w-3xl sm:grid-cols-2`;
  return `${base} sm:grid-cols-2 lg:grid-cols-3`;
}

/**
 * Which card carries the "Recommended" treatment, by position rather than a
 * hardcoded tier name so it survives the catalogue changing. A lone package
 * is never featured: there is nothing to recommend it over, and an ink-filled
 * "Recommended" ribbon on the only available option is noise.
 */
export function featuredIndexFor(count: number): number {
  if (count < 2) return -1;
  return Math.floor((count - 1) / 2);
}

/**
 * Turns a billing-cycle label into the noun that reads correctly after
 * "per". Dynamic plans carry an admin-typed label ("Annual", "Quarterly"),
 * and simply lowercasing it produced "per annual · 365 days" on screen. An
 * unrecognised label falls through lowercased, exactly as before — this only
 * corrects the cases we can be sure about, it never invents a period.
 */
export function periodNoun(label: string): string {
  const known: Record<string, string> = {
    daily: "day",
    weekly: "week",
    fortnightly: "fortnight",
    monthly: "month",
    quarterly: "quarter",
    "half-yearly": "half-year",
    half_yearly: "half-year",
    annual: "year",
    annually: "year",
    yearly: "year",
  };
  const key = label.trim().toLowerCase();
  return known[key] ?? key;
}

/**
 * The billing-period tabs that live inside each card. A single ink block
 * slides behind the selected label (transform + width, measured from the real
 * button so labels of any length — an admin-typed "Half-yearly" — line up),
 * and the label colours cross-fade in step with it. The block stays hidden
 * until it has been measured and only animates after that first placement,
 * so the card never appears with a block sweeping in from the corner.
 */
export function PeriodTabs({
  options,
  value,
  onChange,
  onInk = false,
  label = "Billing period",
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  /** The card behind is the dark featured one — invert the tab colours. */
  onInk?: boolean;
  label?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [animate, setAnimate] = useState(false);

  const measure = useCallback(() => {
    const el = buttons.current.get(value);
    if (!el) return;
    setBox((prev) => {
      const next = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
      return prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next;
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  useEffect(() => {
    // Turn transitions on only once the block has a first position.
    const frame = requestAnimationFrame(() => setAnimate(true));
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return () => cancelAnimationFrame(frame);
    const observer = new ResizeObserver(() => measure());
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [measure]);

  if (options.length < 2) return null;
  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={label}
      className={`relative flex flex-wrap border-[1.5px] ${onInk ? "border-paper/30" : "border-line"}`}
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute left-0 top-0 ${onInk ? "bg-paper" : "bg-ink"} ${
          animate
            ? "transition-[transform,width,height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            : ""
        }`}
        style={{
          opacity: box ? 1 : 0,
          width: box?.w ?? 0,
          height: box?.h ?? 0,
          transform: `translate(${box?.x ?? 0}px, ${box?.y ?? 0}px)`,
        }}
      />
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) buttons.current.set(option.value, node);
              else buttons.current.delete(option.value);
            }}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`relative z-10 min-h-[40px] flex-1 whitespace-nowrap px-2 py-2.5 text-[11.5px] font-bold transition-colors duration-300 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
              onInk
                ? selected
                  ? "text-ink"
                  : "text-paper/65 hover:text-paper"
                : selected
                  ? "text-paper"
                  : "text-mute hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function PricingCard({
  data,
  period,
  onPeriodChange,
}: {
  data: PricingCardData;
  period: string | null;
  onPeriodChange: (value: string) => void;
}) {
  const f = data.isFeatured;
  const selected = data.options.find((o) => o.value === period) ?? data.options[0];
  if (!selected) return null;
  const isCurrent = selected.isCurrent;
  return (
    <div
      // Padding steps up only at `lg`, not `md`: the md range is where the
      // dashboard sidebar (240px) appears and the content column is at its
      // narrowest, so a card there needs its padding tight, not generous.
      //
      // The featured card gets a thicker border and a near-black top-to-
      // bottom gradient (--ink2 into --ink — both already tokens, no new
      // color) rather than a flat fill, without introducing the shadow/radius
      // this app's own sharp-cornered identity deliberately has none of.
      className={`relative flex h-full flex-col gap-5 border-[1.5px] p-5 transition lg:p-6 ${
        f
          ? "border-2 border-ink bg-[linear-gradient(180deg,var(--ink2),var(--ink)_65%)] text-paper"
          : isCurrent
            ? "border-ink bg-paper"
            : "border-line bg-paper hover:border-ink"
      }`}
    >
      {/* Featured accent rail. Absolute, so a featured and a plain card in the
          same row still line up row-for-row. */}
      {f ? <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-hi" /> : null}

      <header className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <h3 className={`text-[12px] font-bold uppercase tracking-[0.13em] ${f ? "text-paper" : "text-ink"}`}>
              {data.name}
            </h3>
            {selected.isUpcoming ? (
              <span className="bg-hi px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-on-hi">
                Upcoming plan
              </span>
            ) : isCurrent ? (
              <span
                className={`border px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.12em] ${
                  f ? "border-paper/40 text-paper" : "border-ink text-ink"
                }`}
              >
                Current plan
              </span>
            ) : f ? (
              <span className="bg-hi px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-on-hi">
                Recommended
              </span>
            ) : null}
          </div>
          {/* Keyed on the period so the badge re-enters with the price. */}
          <div className="min-h-[24px] shrink-0">
            {selected.badgeLabel ? (
              <span
                key={selected.value}
                className="price-swap inline-block bg-accent px-2 py-1 text-[11px] font-bold uppercase leading-none tracking-[0.06em] text-paper"
              >
                {selected.badgeLabel}
              </span>
            ) : null}
          </div>
        </div>

        <PeriodTabs
          options={data.options.map((o) => ({ value: o.value, label: o.label }))}
          value={selected.value}
          onChange={onPeriodChange}
          onInk={f}
        />

        {/* The price block re-mounts on every period change (see `price-swap`),
            and its three lines always occupy the same height — the savings
            line is reserved even when empty — so switching tabs never makes
            the card jump. */}
        <div key={selected.value} className="price-swap flex flex-col gap-1.5" aria-live="polite">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-display text-[40px] leading-[1.05] tracking-tight tabular-nums lg:text-[46px]">
              {selected.priceLabel}
            </span>
            {selected.strikePriceLabel ? (
              <span className={`text-[16px] font-bold tabular-nums line-through ${f ? "text-paper/45" : "text-mute3"}`}>
                {selected.strikePriceLabel}
              </span>
            ) : null}
          </div>
          <span className={`text-[12.5px] ${f ? "text-paper/65" : "text-mute"}`}>{selected.breakdownLabel}</span>
          <span className={`min-h-[20px] text-[13px] font-bold ${f ? "text-positive-on-ink" : "text-positive"}`}>
            {selected.savingsLabel ?? ""}
          </span>
        </div>

        {data.description ? (
          <p className={`text-[12px] leading-snug ${f ? "text-paper/70" : "text-mute"}`}>{data.description}</p>
        ) : null}
      </header>

      {/* `flex-1` on the feature list is what bottom-aligns every card's CTA
          across a row, however many features each one lists. */}
      <ul className="flex flex-1 flex-col gap-2 text-[12px]">
        {data.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2 leading-snug">
            <span aria-hidden className={`mt-[3px] shrink-0 ${f ? "text-hi" : "text-accent"}`}>
              ✓
            </span>
            <span className={f ? "text-paper" : "text-ink"}>{feature}</span>
          </li>
        ))}
      </ul>

      {selected.action}
    </div>
  );
}

export function PricingGrid({
  cards,
  period,
  onPeriodChange,
}: {
  cards: PricingCardData[];
  period: string | null;
  onPeriodChange: (value: string) => void;
}) {
  return (
    <div className={pricingGridClass(cards.length)}>
      {cards.map((card) => (
        <PricingCard key={card.key} data={card} period={period} onPeriodChange={onPeriodChange} />
      ))}
    </div>
  );
}
