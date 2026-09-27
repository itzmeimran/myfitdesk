"use client";

import type { ReactNode } from "react";
import { formatMinor } from "@/core/money/format";

/**
 * The shared pricing-card system behind both subscription pickers —
 * PackagePicker (the fixed Starter/Growth/Pro catalogue) and PlanPicker (the
 * admin-defined dynamic plans). Both screens showed the same card built
 * twice, which is exactly how two renderings of one thing drift apart; the
 * card, its period toggle and its grid live here once and each picker only
 * maps its own row shape into `PricingCardData`.
 *
 * The layout is driven by HOW MANY cards there are, which is the whole point:
 * the catalogue genuinely varies between one, two and three-or-more packages
 * (an admin can publish or archive a plan at any time), and a fixed
 * three-column grid left a visibly empty third column whenever fewer than
 * three were active. See `pricingGridClass`.
 */

export type PricingCardData = {
  /** React key + the card's identity across a period toggle. */
  key: string;
  name: string;
  description: string | null;
  /** Already formatted for display, so this component never touches money maths.
   * For a term longer than a month this is the DISCOUNTED PER-MONTH price
   * (see `derivePriceDisplay`) — never the lump-sum total, which is what
   * `billedLabel` states in words instead. */
  priceLabel: string;
  /** The pre-discount price, struck through, when an offer applies to the
   * price shown "as is" (never set together with `billedLabel` — a struck
   * total next to a per-month figure would compare two different things). */
  strikePriceLabel?: string | null;
  /** e.g. "25% OFF" — rendered beside the struck price. */
  offerLabel?: string | null;
  /** "month" once converted to a per-month figure, otherwise "year" / an
   * admin-defined cycle label. */
  periodLabel: string;
  durationDays: number;
  /** What's actually billed for the full term, e.g. "Billed ₹6,499 every
   * year" — only set once `priceLabel` has been converted to a per-month
   * figure, so the real total is never hidden behind the monthly number. */
  billedLabel?: string | null;
  /** How much cheaper this term is than paying the monthly rate for the same
   * number of months, in rupees — e.g. "Save ₹1,289". Never shown unless the
   * saving is real and positive. */
  savingsLabel?: string | null;
  features: string[];
  isCurrent: boolean;
  isUpcoming?: boolean;
  isFeatured: boolean;
  /** The checkout button. A node rather than a render-prop because both
   * callers are themselves Client Components (a function crossing the RSC
   * boundary is what broke this page once already — see PackagePicker). */
  action: ReactNode;
};

/**
 * Converts a term's total price into what the card actually shows: the
 * regular per-period price as-is for a one-month term (nothing to convert),
 * or — for anything longer — the discounted price PER MONTH, with the real
 * total and the rupee saving spelled out underneath.
 *
 * `regularTotalMinor` is the pre-discount total for the whole term (what the
 * same number of months would cost at the regular monthly rate) — pass
 * `null` when there's no monthly rate to compare against (e.g. a term whose
 * plan has no monthly cycle at all), which simply suppresses the saving.
 *
 * Both callers key "is this longer than a month" off `durationDays`, not the
 * billing-period label — a dynamic plan's label is admin-typed free text
 * (see PlanPicker), while `durationDays` is what every other piece of period
 * math in this app already keys off (30/90/180/365 — see admin's own
 * `terms.ts`).
 */
export function derivePriceDisplay({
  effectiveTotalMinor,
  regularTotalMinor,
  durationDays,
  currency,
  billedPeriodNoun,
  fallbackPeriodLabel,
}: {
  effectiveTotalMinor: number;
  regularTotalMinor: number | null;
  durationDays: number;
  currency: string;
  /** Noun used in "Billed ₹X every {noun}" — e.g. "year", "quarter". */
  billedPeriodNoun: string;
  /** Shown as-is when there's nothing to convert (a one-month term). */
  fallbackPeriodLabel: string;
}): { priceLabel: string; periodLabel: string; billedLabel: string | null; savingsLabel: string | null } {
  const months = durationDays > 0 ? Math.round(durationDays / 30) : 1;
  if (months <= 1) {
    return {
      priceLabel: formatMinor(effectiveTotalMinor, currency),
      periodLabel: fallbackPeriodLabel,
      billedLabel: null,
      savingsLabel: null,
    };
  }
  const monthlyEquivalentMinor = Math.round(effectiveTotalMinor / months);
  const savingsMinor = regularTotalMinor != null ? regularTotalMinor - effectiveTotalMinor : 0;
  return {
    priceLabel: formatMinor(monthlyEquivalentMinor, currency),
    periodLabel: "month",
    billedLabel: `Billed ${formatMinor(effectiveTotalMinor, currency)} every ${billedPeriodNoun}`,
    savingsLabel: savingsMinor > 0 ? `Save ${formatMinor(savingsMinor, currency)}` : null,
  };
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

export function PeriodToggle({
  options,
  value,
  onChange,
  label = "Billing period",
}: {
  options: { value: string; label: string }[];
  value: string | null;
  onChange: (value: string) => void;
  label?: string;
}) {
  if (options.length < 2) return null;
  return (
    <div
      role="group"
      aria-label={label}
      className="mx-auto flex max-w-full flex-wrap items-center justify-center gap-1 border-[1.5px] border-ink bg-paper p-1"
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`px-3.5 py-1.5 text-[12px] font-bold transition sm:px-4 ${
              selected ? "bg-ink text-paper" : "bg-transparent text-mute hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function PricingCard({ data }: { data: PricingCardData }) {
  const f = data.isFeatured;
  return (
    <div
      // Padding steps up only at `lg`, not `md`: the md range is where the
      // dashboard sidebar (240px) appears and the content column is at its
      // narrowest, so a card there needs its padding tight, not generous.
      className={`relative flex h-full flex-col gap-4 border-[1.5px] p-5 transition lg:p-6 ${
        f
          ? "border-ink bg-ink text-paper"
          : data.isCurrent
            ? "border-ink bg-paper"
            : "border-line bg-paper hover:border-ink"
      }`}
    >
      {/* Featured accent rail. Absolute, so a featured and a plain card in the
          same row still line up row-for-row. */}
      {f ? <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-hi" /> : null}

      <header className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <h3
            className={`text-[12px] font-bold uppercase tracking-[0.13em] ${f ? "text-paper" : "text-mute"}`}
          >
            {data.name}
          </h3>
          {data.isUpcoming ? (
            <span className="bg-hi px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-on-hi">
              Upcoming plan
            </span>
          ) : data.isCurrent ? (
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

        {data.strikePriceLabel || data.offerLabel ? (
          <div className="flex flex-wrap items-center gap-2">
            {data.strikePriceLabel ? (
              <span className={`text-[13px] line-through ${f ? "text-paper/50" : "text-mute3"}`}>
                {data.strikePriceLabel}
              </span>
            ) : null}
            {data.offerLabel ? (
              <span className="bg-hi px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-on-hi">
                {data.offerLabel}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          {/* `break-words` + a step-down at the tightest column width: a long
              amount (₹1,29,999.00) in a 3-up column must wrap, never clip. */}
          <span className="font-display text-[26px] leading-[1.1] break-words tabular-nums lg:text-[30px]">
            {data.priceLabel}
          </span>
          <span className={`text-[11.5px] ${f ? "text-paper/70" : "text-mute"}`}>
            {/* A converted per-month price already says so in `billedLabel`
                below — repeating the real term's day count next to "per
                month" would read as a contradiction (e.g. "per month · 365
                days"). */}
            per {data.periodLabel}
            {data.billedLabel ? null : ` · ${data.durationDays} days`}
          </span>
          {data.billedLabel ? (
            <span className={`text-[11.5px] ${f ? "text-paper/60" : "text-mute2"}`}>{data.billedLabel}</span>
          ) : null}
          {data.savingsLabel ? (
            <span
              className={`w-fit px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] ${
                f ? "bg-paper/15 text-paper" : "bg-hi text-on-hi"
              }`}
            >
              {data.savingsLabel}
            </span>
          ) : null}
        </div>

        {data.description ? (
          <p className={`text-[12px] leading-snug ${f ? "text-paper/70" : "text-mute"}`}>
            {data.description}
          </p>
        ) : null}
      </header>

      {/* `flex-1` on the feature list is what bottom-aligns every card's CTA
          across a row, however many features each one lists. */}
      <ul className="flex flex-1 flex-col gap-1.5 text-[12px]">
        {data.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2 leading-snug">
            <span aria-hidden className={`mt-[3px] shrink-0 ${f ? "text-hi" : "text-accent"}`}>
              ✓
            </span>
            <span className={f ? "text-paper" : "text-ink"}>{feature}</span>
          </li>
        ))}
      </ul>

      {data.action}
    </div>
  );
}

export function PricingGrid({ cards }: { cards: PricingCardData[] }) {
  return (
    <div className={pricingGridClass(cards.length)}>
      {cards.map((card) => (
        <PricingCard key={card.key} data={card} />
      ))}
    </div>
  );
}
