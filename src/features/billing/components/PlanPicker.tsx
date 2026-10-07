"use client";

import { CalendarIcon, ConfirmIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { useMemo, useState } from "react";
import { formatMinor } from "@/core/money/format";
import type { PlanWithCycles } from "@/features/billing/queries";
import { PlanCheckoutButton } from "@/features/billing/components/PlanCheckoutButton";
import {
  derivePriceDisplay,
  featuredIndexFor,
  periodNoun,
  PricingGrid,
  type PricingCardData,
  type PricingOption,
} from "@/features/billing/components/PricingCards";

/**
 * The dynamic-plan counterpart to PackagePicker — rendered instead of it
 * when platform_billing_settings.billing_model is "dynamic" (see
 * BillingPage/OnboardingSubscriptionPage). Deliberately a separate
 * component rather than a PackagePicker rewrite: PackagePicker's
 * `{monthly?, yearly?}` grouping is hard-keyed to exactly two periods and
 * genuinely cannot hold a third (e.g. "Quarterly") — see this component's
 * own cycle tabs below, which handle an arbitrary admin-defined set.
 * Everything the two DO share — the card, its period tabs and the
 * count-driven grid — comes from PricingCards rather than being built twice.
 *
 * Each plan can offer a different set of billing cycles (a "Business" plan
 * might have Monthly/Quarterly/Annual while a "Studio" plan only has
 * Monthly/Annual) — the shared selection is the union of every label seen
 * across all plans, and a plan that doesn't have the selected cycle falls
 * back to its first one, mirroring PackagePicker's own `tier.monthly ??
 * tier.yearly` fallback for the same situation.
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
    if (plan.cycles.length === 0) return [];
    const isFeatured = index === featuredIndex;

    const options: PricingOption[] = plan.cycles.map((cycle) => {
      const isCurrent = currentPackageId != null && currentPackageId === cycle.id;
      const isUpcoming = upcomingPackageId != null && upcomingPackageId === cycle.id;
      const offer = cycle.offer;
      const effectiveTotalMinor = offer ? offer.effectivePriceMinor : cycle.priceMinor;

      // A cycle's own `priceMinor` IS the regular monthly rate times its term
      // (the one-package/many-terms model derives it that way — see the
      // admin app's `terms.ts`), so it's already the right "regular total" to
      // compare against without hunting for a separate monthly cycle: any
      // offer on top of it shows as a struck-through regular price, a
      // percentage badge and the rupee saving.
      const pricing = derivePriceDisplay({
        effectiveTotalMinor,
        regularTotalMinor: cycle.priceMinor,
        durationDays: cycle.durationDays,
        currency: cycle.currency,
        fallbackPeriodLabel: periodNoun(cycle.billingPeriod),
      });

      return {
        value: cycle.billingPeriod,
        label: cycle.billingPeriod,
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
          <PlanCheckoutButton
            cycleId={cycle.id}
            label={
              mode === "onboarding"
                ? // Payment happens immediately here too — see PackagePicker's
                  // identical reasoning.
                  `Subscribe for ${formatMinor(effectiveTotalMinor, cycle.currency)}`
                : isCurrent
                  ? `Renew ${cycle.billingPeriod}`
                  : currentPackageId
                    ? `Switch to ${cycle.billingPeriod}`
                    : `Choose ${cycle.billingPeriod}`
            }
            variant={isFeatured ? "primary" : "ink"}
            activatedHref={mode === "onboarding" ? "/onboarding/complete" : undefined}
          />
        ),
      };
    });

    return [
      {
        key: plan.id,
        name: plan.name,
        description: plan.description,
        features: plan.features,
        isFeatured,
        options,
      },
    ];
  });

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <PricingGrid cards={cards} period={period} onPeriodChange={setPeriod} />
    </div>
  );
}
