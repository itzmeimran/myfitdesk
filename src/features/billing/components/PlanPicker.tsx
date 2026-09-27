"use client";

import { useMemo, useState } from "react";
import { formatMinor } from "@/core/money/format";
import type { PlanWithCycles } from "@/features/billing/queries";
import { PlanCheckoutButton } from "@/features/billing/components/PlanCheckoutButton";
import {
  derivePriceDisplay,
  featuredIndexFor,
  PeriodToggle,
  periodNoun,
  PricingGrid,
  type PricingCardData,
} from "@/features/billing/components/PricingCards";

/**
 * The dynamic-plan counterpart to PackagePicker — rendered instead of it
 * when platform_billing_settings.billing_model is "dynamic" (see
 * BillingPage/OnboardingSubscriptionPage). Deliberately a separate
 * component rather than a PackagePicker rewrite: PackagePicker's
 * `{monthly?, yearly?}` grouping is hard-keyed to exactly two periods and
 * genuinely cannot hold a third (e.g. "Quarterly") — see this component's
 * own cycle toggle below, which handles an arbitrary admin-defined set.
 * Everything the two DO share — the card, the toggle chrome and the
 * count-driven grid — comes from PricingCards rather than being built twice.
 *
 * Each plan can offer a different set of billing cycles (a "Business" plan
 * might have Monthly/Quarterly/Annual while a "Studio" plan only has
 * Monthly/Annual) — the toggle shows the union of every label seen across
 * all plans, and a plan that doesn't have the selected cycle falls back to
 * its first one, mirroring PackagePicker's own `tier.monthly ?? tier.yearly`
 * fallback for the same situation.
 */
export function PlanPicker({
  plans,
  currentPackageId,
  upcomingPackageId,
  canRenewCurrent = false,
  mode = "billing",
}: {
  plans: PlanWithCycles[];
  currentPackageId?: string | null;
  upcomingPackageId?: string | null;
  canRenewCurrent?: boolean;
  mode?: "billing" | "onboarding";
}) {
  const periods = useMemo(() => {
    const seen: string[] = [];
    for (const p of plans) {
      for (const c of p.cycles) {
        if (!seen.includes(c.billingPeriod)) seen.push(c.billingPeriod);
      }
    }
    return seen;
  }, [plans]);

  const [period, setPeriod] = useState<string | null>(periods[0] ?? null);

  // Middle plan is "Recommended" — same good/better/best convention as
  // PackagePicker, computed by position so it still makes sense as plans
  // are added or removed, and skipped entirely for a lone plan.
  const featuredIndex = featuredIndexFor(plans.length);

  const cards: PricingCardData[] = plans.flatMap((plan, index) => {
    const cycle = plan.cycles.find((c) => c.billingPeriod === period) ?? plan.cycles[0];
    if (!cycle) return [];
    const isCurrent = currentPackageId != null && currentPackageId === cycle.id;
    const isUpcoming = upcomingPackageId != null && upcomingPackageId === cycle.id;
    const isFeatured = index === featuredIndex;
    const offer = cycle.offer;
    const effectiveTotalMinor = offer ? offer.effectivePriceMinor : cycle.priceMinor;

    // A cycle's own `priceMinor` IS the regular monthly rate times its term
    // (the one-package/many-terms model derives it that way — see the
    // admin app's `terms.ts`), so it's already the right "regular total" to
    // compare against without hunting for a separate monthly cycle. A term
    // longer than a month shows its discounted per-month price instead of
    // the lump sum, with the real total and the rupee saving spelled out —
    // so for that case the plain strike-through/"% OFF" pill (which would
    // otherwise compare a monthly figure against a whole-term total) is
    // left off in favor of `billedLabel`/`savingsLabel` below.
    const months = cycle.durationDays > 0 ? Math.round(cycle.durationDays / 30) : 1;
    const isMonthlyTerm = months <= 1;
    const pricing = derivePriceDisplay({
      effectiveTotalMinor,
      regularTotalMinor: cycle.priceMinor,
      durationDays: cycle.durationDays,
      currency: cycle.currency,
      billedPeriodNoun: periodNoun(cycle.billingPeriod),
      fallbackPeriodLabel: periodNoun(cycle.billingPeriod),
    });

    return [
      {
        key: plan.id,
        name: plan.name,
        description: plan.description,
        priceLabel: pricing.priceLabel,
        strikePriceLabel: isMonthlyTerm && offer ? formatMinor(cycle.priceMinor, cycle.currency) : null,
        offerLabel:
          isMonthlyTerm && offer
            ? offer.discountType === "percent"
              ? `${offer.discountValue}% OFF`
              : `${formatMinor(offer.discountValue, cycle.currency)} OFF`
            : null,
        periodLabel: pricing.periodLabel,
        durationDays: cycle.durationDays,
        billedLabel: pricing.billedLabel,
        savingsLabel: pricing.savingsLabel,
        features: plan.features,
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
          <PlanCheckoutButton
            cycleId={cycle.id}
            label={
              mode === "onboarding"
                ? // Payment happens immediately here too — see PackagePicker's
                  // identical reasoning.
                  `Subscribe for ${formatMinor(offer ? offer.effectivePriceMinor : cycle.priceMinor, cycle.currency)}`
                : isCurrent
                  ? "Renew plan"
                  : currentPackageId
                    ? "Switch to this plan"
                    : "Choose plan"
            }
            variant={mode === "onboarding" || isCurrent || isFeatured ? "primary" : "secondary"}
            activatedHref={mode === "onboarding" ? "/onboarding/complete" : undefined}
          />
        ),
      },
    ];
  });

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <PeriodToggle
        options={periods.map((p) => ({ value: p, label: p }))}
        value={period}
        onChange={setPeriod}
      />

      <PricingGrid cards={cards} />
    </div>
  );
}
