"use client";

import { CalendarIcon, ConfirmIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { useMemo, useState } from "react";
import { formatMinor } from "@/core/money/format";
import type { PlatformPackage } from "@/features/billing/queries";
import { BillingCheckoutButton } from "@/features/billing/components/BillingCheckoutButton";
import {
  derivePriceDisplay,
  featuredIndexFor,
  PricingGrid,
  type PricingCardData,
  type PricingOption,
} from "@/features/billing/components/PricingCards";

/**
 * A package's `code` carries its tier and period as `<tier>_monthly` /
 * `<tier>_yearly` (migrations 0031/0033) — stripping the period suffix is
 * what lets the Monthly/Yearly tabs below find "the other period" for the
 * same tier, without a separate grouping column.
 */
function tierKeyOf(code: string): string {
  return code.replace(/_(monthly|yearly)$/, "");
}

type Period = "monthly" | "yearly";

const PERIOD_LABEL: Record<Period, string> = { monthly: "Monthly", yearly: "Yearly" };

/**
 * The Monthly/Yearly package picker shared by /dashboard/billing and
 * /onboarding/subscription — one tier per card (Starter/Growth/Pro), priced
 * for whichever period is selected.
 *
 * The card, its period tabs and the grid all come from PricingCards, which
 * this shares with PlanPicker; this component only decides which packages
 * exist, how they group into tiers, and what the button on each one says. In
 * particular the grid is sized from the number of tiers actually on offer
 * (see `pricingGridClass`) — the catalogue really does vary between one, two
 * and three active packages.
 *
 * There is deliberately no ✓/— feature comparison: every tier's `features`
 * list is identical (migration 0031) and only the limits differ, so every
 * feature always shows ✓, never a fabricated "not included" dash.
 *
 * Switching period is purely a display choice over the already-fetched
 * `packages` — no extra fetch, since the yearly variant of every tier is
 * already in the same active-packages list (see PlatformPackage/
 * listActivePackages).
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
   * page labels the subscribed tier "Renew" and stays put after renewing.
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

  const [period, setPeriod] = useState<Period>("monthly");

  const cards: PricingCardData[] = tiers.flatMap((tier, index) => {
    const first = tier.monthly ?? tier.yearly;
    if (!first) return [];
    const isFeatured = index === featuredIndex;

    const options: PricingOption[] = (["monthly", "yearly"] as const).flatMap((periodKey) => {
      const p = tier[periodKey];
      if (!p) return [];
      const isCurrent = currentPackageId != null && currentPackageId === p.id;
      const isUpcoming = upcomingPackageId != null && upcomingPackageId === p.id;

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
        fallbackPeriodLabel: p.billingPeriod === "yearly" ? "year" : "month",
      });

      return [
        {
          value: periodKey,
          label: PERIOD_LABEL[periodKey],
          ...pricing,
          isCurrent,
          isUpcoming,
          action: isUpcoming ? (
            <Button variant="secondary" fullWidth icon={CalendarIcon} disabled>
              Scheduled
            </Button>
          ) : isCurrent && !canRenewCurrent && mode === "billing" ? (
            <Button variant="secondary" fullWidth icon={ConfirmIcon} disabled>
              Current plan
            </Button>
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
                    ? `Renew ${PERIOD_LABEL[periodKey]}`
                    : currentPackageId
                      ? `Switch to ${PERIOD_LABEL[periodKey]}`
                      : `Choose ${PERIOD_LABEL[periodKey]}`
              }
              // The featured card's background is ink, so the ink button would
              // be invisible on it — it takes the accent fill instead.
              variant={isFeatured ? "primary" : "ink"}
              activatedHref={mode === "onboarding" ? "/onboarding/complete" : undefined}
            />
          ),
        },
      ];
    });

    return [
      {
        key: tierKeyOf(first.code),
        name: first.name,
        description: first.description,
        features: first.features,
        isFeatured,
        options,
      },
    ];
  });

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <PricingGrid cards={cards} period={period} onPeriodChange={(next) => setPeriod(next as Period)} />
    </div>
  );
}
