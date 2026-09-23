"use client";

import { useMemo, useState } from "react";
import { formatMinor } from "@/core/money/format";
import type { PlanWithCycles } from "@/features/billing/queries";
import { PlanCheckoutButton } from "@/features/billing/components/PlanCheckoutButton";
import {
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

    return [
      {
        key: plan.id,
        name: plan.name,
        description: plan.description,
        priceLabel: formatMinor(offer ? offer.effectivePriceMinor : cycle.priceMinor, cycle.currency),
        strikePriceLabel: offer ? formatMinor(cycle.priceMinor, cycle.currency) : null,
        offerLabel: offer
          ? offer.discountType === "percent"
            ? `${offer.discountValue}% OFF`
            : `${formatMinor(offer.discountValue, cycle.currency)} OFF`
          : null,
        periodLabel: periodNoun(cycle.billingPeriod),
        durationDays: cycle.durationDays,
        limits: [
          { label: "Branches", value: cycle.maxBranches },
          { label: "Members", value: cycle.maxMembers },
          { label: "Staff logins", value: cycle.maxStaff },
        ],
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
