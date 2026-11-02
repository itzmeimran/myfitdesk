"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { AccessScanner } from "@/features/billing/components/AccessScanner";
import { formatMinorRounded } from "@/core/money/format";

/**
 * The shared pricing-card system behind both subscription pickers —
 * PackagePicker (the fixed Starter/Growth/Pro catalogue) and PlanPicker (the
 * admin-defined dynamic plans). Both screens showed the same card built
 * twice, which is exactly how two renderings of one thing drift apart; the
 * card, its period tabs and its grid live here once and each picker only
 * maps its own row shape into `PricingCardData`.
 *
 * The billing-period tabs live INSIDE each card and the card leads with the
 * billed total ("Change Plan Cards" design, 1a). The selected period is local
 * to each card, so comparing one package at a different duration never
 * changes the other packages.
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
  /** The premium card: warm gold surface, accent rail and accent button. */
  isFeatured: boolean;
  /** Shows the live door-entry panel (the biometric Smart Access tier). */
  accessPreview?: boolean;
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
  const priceLabel = formatMinorRounded(effectiveTotalMinor, currency);
  const months = durationDays > 0 ? Math.round(durationDays / 30) : 1;

  let breakdownLabel: string;
  if (months <= 1) {
    breakdownLabel = `per ${fallbackPeriodLabel} · ${durationDays} days`;
  } else {
    const monthly = formatMinorRounded(Math.round(effectiveTotalMinor / months), currency);
    const billed = months === 12 ? "billed yearly" : `billed every ${months} months`;
    breakdownLabel = `${monthly}/mo · ${billed}`;
  }

  let strikePriceLabel: string | null = null;
  let badgeLabel: string | null = null;
  let savingsLabel: string | null = null;
  if (regularTotalMinor != null && regularTotalMinor > effectiveTotalMinor) {
    const savedMinor = regularTotalMinor - effectiveTotalMinor;
    const percent = Math.round((savedMinor / regularTotalMinor) * 100);
    strikePriceLabel = formatMinorRounded(regularTotalMinor, currency);
    if (percent >= 1) badgeLabel = `${percent}% OFF`;
    savingsLabel = `You save ${formatMinorRounded(savedMinor, currency)} ${months > 1 ? "vs monthly" : "with this offer"}`;
  }

  return { priceLabel, strikePriceLabel, badgeLabel, breakdownLabel, savingsLabel };
}

/**
 * Column layout as a function of how many packages are actually on offer.
 *
 * One card is centred at a readable width instead of stretching the full
 * content column; everything else is an auto-fit grid, so the number of
 * columns follows the room the card has rather than a breakpoint (the
 * dashboard's content column changes width at every step: 240px sidebar from
 * `md`, capped at 896px). On `xl` screens, where the viewport has room the
 * column does not, the grid breaks out 3rem either side so cards are not
 * squeezed by that cap. A pair or a foursome needs 22rem a card, so they go
 * side by side from ~740px and stack below it; three or more settle at 19rem
 * and wrap, never going narrower — a price broke across two lines at ~196px
 * (₹1,499.0 / 0) before this was measured, so a large catalogue grows
 * downwards instead of shrinking each card past legible.
 */
export function pricingGridClass(count: number): string {
  if (count <= 1) return "mx-auto w-full max-w-[26rem]";
  // Cards keep a natural width (the design's 450px) and the row is centred, so
  // a pair does not stretch across the whole screen.
  return "grid w-full items-stretch justify-center gap-4 lg:gap-6 grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),26rem))]";
}

/**
 * Which card carries the premium treatment (warm gold card, accent rail,
 * accent button), by position rather than a hardcoded tier name so it survives
 * the catalogue changing. A lone package is never featured: there is nothing
 * to recommend it over.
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

/** True for a plan sold as the biometric door-access tier, which is the one
 * that earns the live entry panel. Matched on the name because the catalogue
 * carries no such flag; a plan with another name simply gets the premium card
 * without the panel. */
export function isAccessPlanName(name: string): boolean {
  return /smart\s*access|biometric/i.test(name);
}

/** What a package lists when nothing was entered for it, so the card is never
 * a price with an empty body. Both lists are capabilities every gym has. */
export function fallbackFeatures(accessPreview: boolean): string[] {
  return accessPreview
    ? [
        "Everything in Standard",
        "Face, fingerprint & RFID card entry",
        "Smart lock — expired members can’t enter",
        "Automatic check-in on every entry",
      ]
    : [
        "Members, packages & renewals",
        "Billing, invoices & payments",
        "Manual & QR attendance",
        "WhatsApp reminders & reports",
      ];
}

/**
 * The big price. When the label changes it counts to the new figure (450ms,
 * ease-out) instead of swapping, matching the design. The label's own prefix and
 * suffix are kept; only its first number is animated, and reduced-motion users
 * get the new value at once.
 */
function AnimatedPrice({ label, className }: { label: string; className?: string }) {
  const match = /\d[\d,]*(?:\.\d+)?/.exec(label);
  const target = match ? Number(match[0].replace(/,/g, "")) : null;
  const [shown, setShown] = useState<number | null>(target);
  const shownRef = useRef<number | null>(target);

  useEffect(() => {
    if (target == null) return;
    const from = shownRef.current ?? target;
    if (from === target) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const k = reduce ? 1 : Math.min(1, (now - start) / 450);
      const eased = 1 - Math.pow(1 - k, 3);
      const value = Math.round(from + (target - from) * eased);
      shownRef.current = value;
      setShown(value);
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  if (!match || target == null || shown == null) return <span className={className}>{label}</span>;
  const text =
    label.slice(0, match.index) +
    shown.toLocaleString("en-IN", { maximumFractionDigits: 2 }) +
    label.slice(match.index + match[0].length);
  return (
    <span className={className} aria-label={label}>
      {text}
    </span>
  );
}

/**
 * The billing-period tabs that live inside each card: a recessed track with a
 * single block that slides behind the selected label (transform + size,
 * measured from the real button so labels of any length — an admin-typed
 * "Half-yearly" — line up). The block stays hidden until it has been measured
 * and only animates after that first placement, so the card never appears with
 * a block sweeping in from the corner.
 *
 * Four periods sit in one row once the card is wide enough (`@[24rem]`);
 * narrower, they wrap to two rows of two rather than squeezing "Half-yearly"
 * into ~60px. The measured block follows either layout.
 */
export function PeriodTabs({
  options,
  value,
  onChange,
  premium = false,
  label = "Billing period",
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  /** The warm Smart Access card: gold track, accent block, white label. */
  premium?: boolean;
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
  const columns = Math.min(options.length, 4);
  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={label}
      style={{ "--cols": columns } as CSSProperties}
      className={`relative grid p-1 ${
        columns > 3
          ? "grid-cols-2 @[24rem]:grid-cols-[repeat(var(--cols),minmax(0,1fr))]"
          : "grid-cols-[repeat(var(--cols),minmax(0,1fr))]"
      } ${premium ? "bg-gold-tab" : "bg-wash"}`}
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute left-0 top-0 ${
          premium ? "bg-accent" : "bg-card shadow-[0_1px_3px_rgba(60,40,20,0.15)]"
        } ${
          animate
            ? "transition-[transform,width,height] duration-[350ms] ease-[cubic-bezier(0.3,0.8,0.3,1)] motion-reduce:transition-none"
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
            className={`relative z-10 min-h-[40px] whitespace-nowrap px-1 py-2.5 text-[12.5px] font-semibold transition-colors duration-300 @[24rem]:text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
              premium && selected ? "text-white" : selected ? "text-ink" : "text-ink/70 hover:text-ink"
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
  index = 0,
}: {
  data: PricingCardData;
  /** Position in the grid — only staggers the entrance. */
  index?: number;
}) {
  const [period, setPeriod] = useState<string | null>(
    (data.options.find((o) => o.isCurrent) ?? data.options[0])?.value ?? null,
  );
  const f = data.isFeatured;
  const features = data.features.length > 0 ? data.features : fallbackFeatures(Boolean(data.accessPreview));
  const selected = data.options.find((o) => o.value === period) ?? data.options[0];
  if (!selected) return null;
  const isCurrent = selected.isCurrent;

  const chipClass = "inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-[5px] text-[12px] font-bold";
  const chip = selected.isUpcoming ? (
    <span className={`${chipClass} bg-hi uppercase tracking-[0.1em] text-on-hi`}>Upcoming plan</span>
  ) : isCurrent ? (
    <span className={`${chipClass} bg-positive/10 font-semibold text-positive`}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-positive" />
      Current plan
    </span>
  ) : f ? (
    <span className={`${chipClass} bg-gold-chip uppercase tracking-[0.12em] text-caution`}>
      {data.accessPreview ? "Biometric" : "Recommended"}
    </span>
  ) : null;

  return (
    // The wrapper is the size container: padding, gaps and the price scale with
    // the width the card was actually given, not the viewport, because the
    // dashboard column (sidebar, max-width, one-vs-two columns) decides that.
    <div className="pc-rise @container h-full" style={{ animationDelay: `${index * 0.12}s` }}>
      <article
        className={`relative flex h-full flex-col gap-4 overflow-hidden p-5 transition-[transform,box-shadow,border-color] duration-300 motion-safe:hover:-translate-y-1 @[24rem]:gap-5 @[24rem]:p-6 ${
          f
            ? "border-[1.5px] border-gold-line bg-caution-bg hover:shadow-[0_22px_46px_-22px_rgba(192,57,26,0.35)]"
            : "border border-line bg-card hover:border-[#cbbda8] hover:shadow-[0_18px_40px_-22px_rgba(60,40,20,0.35)]"
        }`}
      >
        {f ? (
          <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] overflow-hidden bg-accent">
            <span className="pc-sheen absolute inset-y-0 w-2/5 bg-[linear-gradient(90deg,transparent,var(--hi),transparent)] motion-reduce:hidden" />
          </span>
        ) : null}

        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="break-words text-[12.5px] font-bold uppercase tracking-[0.2em] text-ink">{data.name}</h3>
            {data.description ? <p className="text-[13.5px] leading-snug text-mute">{data.description}</p> : null}
          </div>
          {chip}
        </header>

        {data.accessPreview ? <AccessScanner /> : null}

        <PeriodTabs
          options={data.options.map((o) => ({ value: o.value, label: o.label }))}
          value={selected.value}
          onChange={setPeriod}
          premium={f}
        />

        {/* The price block re-mounts on every period change (see `price-swap`),
            and its three lines always occupy the same height — the savings
            line is reserved even when empty — so switching tabs never makes
            the card jump. */}
        <div className="flex flex-col gap-1.5" aria-live="polite">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
            <AnimatedPrice
              label={selected.priceLabel}
              className="font-display text-[clamp(2rem,11cqw,2.75rem)] leading-none tracking-tight tabular-nums"
            />
            {selected.strikePriceLabel ? (
              <span className="text-[16px] font-bold tabular-nums text-mute3 line-through">{selected.strikePriceLabel}</span>
            ) : null}
            {selected.badgeLabel ? (
              <span className="bg-positive/10 px-2 py-1 text-[12px] font-bold uppercase text-positive">
                {selected.badgeLabel}
              </span>
            ) : null}
          </div>
          <span className="text-[14px] text-mute">{selected.breakdownLabel}</span>
          <span className="min-h-[20px] text-[13px] font-bold text-positive">{selected.savingsLabel ?? ""}</span>
        </div>

        <div aria-hidden className={`h-px ${f ? "bg-caution-line" : "bg-line"}`} />

        {/* `flex-1` on the feature list is what bottom-aligns every card's CTA
            across a row, however many features each one lists. */}
        <ul className="flex flex-1 flex-col gap-2.5 text-[14.5px]">
          {features.map((feature, i) => (
            <li
              key={feature}
              className="pc-feature flex items-start gap-2.5 leading-snug"
              style={{ animationDelay: `${0.25 + Math.min(i, 8) * 0.07}s` }}
            >
              <span aria-hidden className={`mt-[7px] h-[5px] w-[5px] flex-shrink-0 ${f ? "bg-accent" : "bg-mute3"}`} />
              <span className={f ? "font-semibold" : undefined}>{feature}</span>
            </li>
          ))}
        </ul>

        {selected.action}
      </article>
    </div>
  );
}

export function PricingGrid({
  cards,
}: {
  cards: PricingCardData[];
}) {
  return (
    <div className={pricingGridClass(cards.length)}>
      {cards.map((card, i) => (
        <PricingCard key={card.key} data={card} index={i} />
      ))}
    </div>
  );
}
