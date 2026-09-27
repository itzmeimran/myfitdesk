"use client";

import { useMemo, useState } from "react";
import { formatMinor } from "@/core/money/format";
import type { PlatformPackage } from "@/features/billing/queries";
import { BillingCheckoutButton } from "@/features/billing/components/BillingCheckoutButton";
import {
  derivePriceDisplay,
  featuredIndexFor,
  PeriodToggle,
  PricingGrid,
  type PricingCardData,
} from "@/features/billing/components/PricingCards";

/**
 * A package's `code` carries its tier and period as `<tier>_monthly` /
 * `<tier>_yearly` (migrations 0031/0033) — stripping the period suffix is
 * what lets the Monthly/Yearly toggle below find "the other period" for the
 * same tier, without a separate grouping column.
 */
function tierKeyOf(code: string): string {
  return code.replace(/_(monthly|yearly)$/, "");
}

type Period = "monthly" | "yearly";

/**
 * The Monthly/Yearly package picker shared by /dashboard/billing and
 * /onboarding/subscription — one tier per card (Starter/Growth/Pro), priced
 * for whichever period is toggled.
 *
 * The card, the toggle and the grid all come from PricingCards, which this
 * shares with PlanPicker; this component only decides which packages exist,
 * how they group into tiers, and what the button on each one says. In
 * particular the grid is sized from the number of tiers actually on offer
 * (see `pricingGridClass`) — the catalogue really does vary between one, two
 * and three active packages, and this used to be a hardcoded three-column
 * grid that left an empty column whenever fewer than three were published.
 *
 * There is deliberately no ✓/— feature comparison: every tier's `features`
 * list is identical (migration 0031) and only the limits differ, so every
 * feature always shows ✓, never a fabricated "not included" dash.
 *
 * Toggling is purely a display choice over the already-fetched `packages` —
 * no extra fetch, since the yearly variant of every tier is already in the
 * same active-packages list (see PlatformPackage/listActivePackages).
 */
export function PackagePicker({
  packages,
  currentPackageId,
  upcomingPackageId,
  canRenewCurrent = false,
  mode = "billing",
}: {
  packages: PlatformPackage[];
  /** Only the dashboard billing page passes this — highlights the tier the
   * org is currently subscribed to. Onboarding has no subscription yet. */
  currentPackageId?: string | null;
  upcomingPackageId?: string | null;
  canRenewCurrent?: boolean;
  /** Which screen this picker is on, which is the only thing that differs
   * between the two: onboarding shows one identical solid CTA per card and
   * moves on to the dashboard once a package activates, while the billing
   * page labels the subscribed tier "Renew", outlines the non-featured
   * cards, and stays put after renewing.
   *
   * This is deliberately a plain string rather than the `renderAction`
   * render-prop it replaces. Both call sites are Server Components, and a
   * function cannot cross the RSC boundary into a Client Component — that
   * threw "Functions cannot be passed directly to Client Components" on
   * every single /dashboard/billing and /onboarding/subscription load. */
  mode?: "billing" | "onboarding";
}) {
  const tiers = useMemo(() => {
    const byTier = new Map<string, { monthly?: PlatformPackage; yearly?: PlatformPackage; sortOrder: number }>();
    packages.forEach((p, index) => {
      const key = tierKeyOf(p.code);
      const entry = byTier.get(key) ?? { sortOrder: index };
      entry[p.billingPeriod] = p;
      entry.sortOrder = Math.min(entry.sortOrder, index);
      byTier.set(key, entry);
    });
    return [...byTier.values()].sort((a, b) => a.sortOrder - b.sortOrder);
  }, [packages]);

  // "Growth" is pinned as the recommended tier by name (owner decision) —
  // not by position, since an archived variant on either side (as happened
  // when pro_monthly was archived but pro_yearly wasn't) can shift which
  // index is "middle" without changing which tier is actually the
  // recommended one. Falls back to the middle position (`featuredIndexFor`)
  // if no tier is named "Growth", so this still makes sense for a catalogue
  // that doesn't have that tier at all.
  //
  // `featuredIndexFor` is consulted FIRST for the single-tier case, and that
  // takes precedence over the name pin: with only one package on offer there
  // is nothing to recommend it over, so an ink-filled "Recommended" ribbon on
  // the only available option is noise — even when that one tier is Growth.
  const positionalFeaturedIndex = featuredIndexFor(tiers.length);
  const namedFeaturedIndex = tiers.findIndex((t) => (t.monthly ?? t.yearly)?.name.toLowerCase() === "growth");
  const featuredIndex =
    positionalFeaturedIndex === -1 ? -1 : namedFeaturedIndex !== -1 ? namedFeaturedIndex : positionalFeaturedIndex;

  const hasYearlyOption = tiers.some((t) => t.monthly && t.yearly);
  const [period, setPeriod] = useState<Period>("monthly");

  // A representative saving to show on the toggle itself — the discount is
  // the same 10x-monthly formula for every tier (see migration 0033), so
  // the first tier with both periods is a fair stand-in rather than
  // recomputing per card.
  const savingsPercent = useMemo(() => {
    const pair = tiers.find((t) => t.monthly && t.yearly);
    if (!pair?.monthly || !pair.yearly) return null;
    const fullYearAtMonthlyRate = pair.monthly.priceMinor * 12;
    if (fullYearAtMonthlyRate <= 0) return null;
    const percent = Math.round((1 - pair.yearly.priceMinor / fullYearAtMonthlyRate) * 100);
    return percent > 0 ? percent : null;
  }, [tiers]);

  const cards: PricingCardData[] = tiers.flatMap((tier, index) => {
    const p = tier[period] ?? tier.monthly ?? tier.yearly;
    if (!p) return [];
    const isCurrent = currentPackageId != null && currentPackageId === p.id;
    const isUpcoming = upcomingPackageId != null && upcomingPackageId === p.id;
    const isFeatured = index === featuredIndex;

    // The regular reference rate is this tier's own monthly price — a yearly
    // tier's price is set independently by an admin, not derived from it, so
    // the saving has to be measured against the tier's actual monthly price,
    // not assumed. No monthly variant published for this tier -> nothing to
    // compare against, and no saving is shown rather than a guessed one.
    const monthsInTerm = p.durationDays > 0 ? Math.round(p.durationDays / 30) : 1;
    const regularTotalMinor =
      tier.monthly && p.billingPeriod !== "monthly" ? tier.monthly.priceMinor * monthsInTerm : null;
    const pricing = derivePriceDisplay({
      effectiveTotalMinor: p.priceMinor,
      regularTotalMinor,
      durationDays: p.durationDays,
      currency: p.currency,
      billedPeriodNoun: p.billingPeriod === "yearly" ? "year" : "month",
      fallbackPeriodLabel: p.billingPeriod === "yearly" ? "year" : "month",
    });

    return [
      {
        key: tierKeyOf(p.code),
        name: p.name,
        description: p.description,
        priceLabel: pricing.priceLabel,
        periodLabel: pricing.periodLabel,
        durationDays: p.durationDays,
        billedLabel: pricing.billedLabel,
        savingsLabel: pricing.savingsLabel,
        features: p.features,
        isCurrent,
        isUpcoming,
        isFeatured,
        action: isUpcoming ? (
          <button
            type="button"
            disabled
            className="w-full border-[1.5px] border-ink bg-sand py-3 text-[12.5px] font-bold text-ink disabled:cursor-not-allowed"
          >
            Scheduled
          </button>
        ) : isCurrent && !canRenewCurrent && mode === "billing" ? (
          <button
            type="button"
            disabled
            className="w-full border-[1.5px] border-ink bg-sand py-3 text-[12.5px] font-bold text-ink disabled:cursor-not-allowed"
          >
            Current plan
          </button>
        ) : (
          <BillingCheckoutButton
            packageId={p.id}
            label={
              mode === "onboarding"
                ? // Payment happens immediately on this screen — the CTA says
                  // so rather than a generic "Choose", per the spec's own
                  // rule that wording must match actual business behavior.
                  `Subscribe for ${formatMinor(p.priceMinor, p.currency)}`
                : isCurrent
                  ? "Renew plan"
                  : currentPackageId
                    ? "Switch to this plan"
                    : "Choose plan"
            }
            // The featured card's background is ink, so an outline button
            // would be invisible on it — it always gets the solid fill, as
            // does the tier the org is already on.
            variant={mode === "onboarding" || isCurrent || isFeatured ? "primary" : "secondary"}
            activatedHref={mode === "onboarding" ? "/onboarding/complete" : undefined}
          />
        ),
      },
    ];
  });

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      {hasYearlyOption ? (
        <PeriodToggle
          options={[
            { value: "monthly", label: "Monthly" },
            { value: "yearly", label: `Yearly${savingsPercent ? ` · save ${savingsPercent}%` : ""}` },
          ]}
          value={period}
          onChange={(next) => setPeriod(next as Period)}
        />
      ) : null}

      <PricingGrid cards={cards} />
    </div>
  );
}
