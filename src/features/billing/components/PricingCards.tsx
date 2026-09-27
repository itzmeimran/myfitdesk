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
  /** Already formatted for display — always the actual amount billed for the
   * whole term (never a per-month conversion), so the big number on the card
   * always matches what checkout actually charges. */
  priceLabel: string;
  /** The pre-discount price, struck through, when an offer applies. */
  strikePriceLabel?: string | null;
  /** e.g. "25% OFF" — rendered beside the struck price. */
  offerLabel?: string | null;
  /** "month", "year", or an admin-defined cycle label — only shown (as
   * "per {periodLabel}") for a one-month term; a longer term shows
   * `termBreakdownLabel` instead. */
  periodLabel: string;
  durationDays: number;
  /** "₹521.13 x 3 Month" — the discounted per-month rate times the number of
   * months, shown under the big total for any term longer than a month. */
  termBreakdownLabel?: string | null;
  /** The two-section savings pill under the breakdown line — rupee savings
   * per month, and the percentage that represents — shown only when the
   * saving is real and positive. Never set for a one-month term: there's
   * nothing to compare it against. */
  savingsBadge?: { perMonthLabel: string; percentLabel: string } | null;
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
 * Works out what the price block under a card's name actually shows.
 *
 * A one-month term just shows its own price with no further breakdown —
 * there's nothing to compare it against. Anything longer shows the real
 * billed total as the big number, "₹<monthly rate> x <N> Month" underneath
 * (the discounted per-month rate this term works out to), and — only when
 * `regularTotalMinor` shows a real, positive saving — a two-part badge with
 * the rupee saving per month and the percentage it represents.
 *
 * `regularTotalMinor` is the pre-discount total for the whole term (what the
 * same number of months would cost at the regular monthly rate) — pass
 * `null` when there's no monthly rate to compare against (e.g. a term whose
 * plan has no monthly cycle at all), which simply suppresses the badge.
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
  fallbackPeriodLabel,
}: {
  effectiveTotalMinor: number;
  regularTotalMinor: number | null;
  durationDays: number;
  currency: string;
  /** Shown as "per {this}" when there's nothing to convert (a one-month term). */
  fallbackPeriodLabel: string;
}): {
  priceLabel: string;
  periodLabel: string;
  termBreakdownLabel: string | null;
  savingsBadge: { perMonthLabel: string; percentLabel: string } | null;
} {
  const priceLabel = formatMinor(effectiveTotalMinor, currency);
  const months = durationDays > 0 ? Math.round(durationDays / 30) : 1;
  if (months <= 1) {
    return { priceLabel, periodLabel: fallbackPeriodLabel, termBreakdownLabel: null, savingsBadge: null };
  }

  // This branch only runs once `months > 1` (see the guard above), so the
  // plural is never wrong here.
  const monthlyEquivalentMinor = Math.round(effectiveTotalMinor / months);
  const termBreakdownLabel = `${formatMinor(monthlyEquivalentMinor, currency)} × ${months} months`;

  let savingsBadge: { perMonthLabel: string; percentLabel: string } | null = null;
  if (regularTotalMinor != null) {
    const totalSavingsMinor = regularTotalMinor - effectiveTotalMinor;
    if (totalSavingsMinor > 0) {
      const perMonthSavingsMinor = Math.round(totalSavingsMinor / months);
      const percent = Math.round((totalSavingsMinor / regularTotalMinor) * 100);
      savingsBadge = {
        perMonthLabel: `Save ${formatMinor(perMonthSavingsMinor, currency)}/mo`,
        percentLabel: `${percent}% off`,
      };
    }
  }

  return { priceLabel, periodLabel: fallbackPeriodLabel, termBreakdownLabel, savingsBadge };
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
      //
      // The featured card gets a thicker border and a near-black top-to-
      // bottom gradient (--ink2 into --ink — both already tokens, no new
      // color) rather than a flat fill: a hairline-thin highlight at the
      // top is what reads as "considered" on a dark card instead of just
      // "colored in", without introducing the shadow/radius this app's own
      // sharp-cornered identity deliberately has none of.
      className={`relative flex h-full flex-col gap-5 border-[1.5px] p-6 transition lg:p-7 ${
        f
          ? "border-2 border-ink bg-[linear-gradient(180deg,var(--ink2),var(--ink)_65%)] text-paper"
          : data.isCurrent
            ? "border-ink bg-paper"
            : "border-line bg-paper hover:border-ink"
      }`}
    >
      {/* Featured accent rail. Absolute, so a featured and a plain card in the
          same row still line up row-for-row. */}
      {f ? <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-hi" /> : null}

      <header className="flex flex-col gap-3">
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

        {/* A hairline separates identity (name, tags) from the price data
            below it — the same "structure encodes information" device the
            rest of this app already leans on, not decoration. */}
        <div
          className={`flex flex-col gap-1.5 border-t pt-3 ${f ? "border-paper/15" : "border-line"}`}
        >
          {/* `break-words` + a step-down at the tightest column width: a long
              amount (₹1,29,999.00) in a 3-up column must wrap, never clip. */}
          <span className="font-display text-[32px] leading-[1.05] tracking-tight break-words tabular-nums lg:text-[38px]">
            {data.priceLabel}
          </span>
          {data.termBreakdownLabel ? (
            <span className={`text-[11.5px] ${f ? "text-paper/65" : "text-mute"}`}>
              {data.termBreakdownLabel}
            </span>
          ) : (
            <span className={`text-[11.5px] ${f ? "text-paper/65" : "text-mute"}`}>
              per {data.periodLabel} · {data.durationDays} days
            </span>
          )}
          {data.savingsBadge ? (
            <div
              className={`mt-1 inline-flex w-fit items-stretch divide-x text-[10.5px] font-bold ${
                f
                  ? "divide-positive-on-ink/25 border-[1.5px] border-positive-on-ink/35 bg-positive-on-ink/10"
                  : "divide-positive/25 border-[1.5px] border-positive/30 bg-positive/10"
              }`}
            >
              <span className={`flex items-center px-2 py-1 ${f ? "text-positive-on-ink" : "text-positive"}`}>
                {data.savingsBadge.perMonthLabel}
              </span>
              <span
                className={`flex items-center px-2 py-1 ${
                  f ? "bg-positive-on-ink text-ink" : "bg-positive text-on-positive"
                }`}
              >
                {data.savingsBadge.percentLabel}
              </span>
            </div>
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
