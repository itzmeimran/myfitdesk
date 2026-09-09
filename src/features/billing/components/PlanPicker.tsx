"use client";

import { useMemo, useState } from "react";
import { formatMinor } from "@/core/money/format";
import type { PlanWithCycles } from "@/features/billing/queries";
import { PlanCheckoutButton } from "@/features/billing/components/PlanCheckoutButton";

/**
 * The dynamic-plan counterpart to PackagePicker — rendered instead of it
 * when platform_billing_settings.billing_model is "dynamic" (see
 * BillingPage/OnboardingSubscriptionPage). Deliberately a separate
 * component rather than a PackagePicker rewrite: PackagePicker's
 * `{monthly?, yearly?}` grouping is hard-keyed to exactly two periods and
 * genuinely cannot hold a third (e.g. "Quarterly") — see this component's
 * own cycle toggle below, which handles an arbitrary admin-defined set.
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
  mode = "billing",
}: {
  plans: PlanWithCycles[];
  currentPackageId?: string | null;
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
  // are added or removed.
  const featuredIndex = plans.length > 0 ? Math.floor((plans.length - 1) / 2) : -1;

  return (
    <div className="flex flex-col gap-4">
      {periods.length > 1 ? (
        <div className="mx-auto flex flex-wrap items-center gap-[3px] border-[1.5px] border-ink p-[3px]">
          {periods.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`px-4 py-1.5 text-[12px] font-bold transition ${
                period === p ? "bg-ink text-paper" : "bg-transparent text-mute"
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      ) : null}

      <div
        className="flex flex-col gap-3 md:grid md:gap-0 md:border-[1.5px] md:border-ink"
        style={{ gridTemplateColumns: `repeat(${Math.max(plans.length, 1)}, minmax(0, 1fr))` }}
      >
        {plans.map((plan, index) => {
          const cycle = plan.cycles.find((c) => c.billingPeriod === period) ?? plan.cycles[0];
          if (!cycle) return null;
          const isCurrent = currentPackageId != null && currentPackageId === cycle.id;
          const isFeatured = index === featuredIndex;
          const hasOffer = cycle.offer !== null;

          return (
            <div
              key={plan.id}
              className={`flex h-full flex-col gap-3 border-[1.5px] p-4 md:border-0 md:p-8 ${
                isFeatured ? "bg-ink text-paper" : ""
              } ${isCurrent || isFeatured ? "border-ink" : "border-line"}`}
            >
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[12px] font-bold uppercase tracking-[0.13em] ${
                      isFeatured ? "text-paper" : "text-mute"
                    }`}
                  >
                    {plan.name}
                  </span>
                  {isCurrent ? (
                    <span
                      className={`text-[9.5px] font-bold uppercase tracking-[0.12em] ${
                        isFeatured ? "text-paper" : "text-mute"
                      }`}
                    >
                      Current
                    </span>
                  ) : isFeatured ? (
                    <span className="bg-hi px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-on-hi">
                      Recommended
                    </span>
                  ) : null}
                </div>

                {hasOffer && cycle.offer ? (
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span
                      className={`text-[14px] line-through ${isFeatured ? "text-paper/50" : "text-mute3"}`}
                    >
                      {formatMinor(cycle.priceMinor, cycle.currency)}
                    </span>
                    <span className="bg-hi px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-on-hi">
                      {cycle.offer.discountType === "percent"
                        ? `${cycle.offer.discountValue}% OFF`
                        : `${formatMinor(cycle.offer.discountValue, cycle.currency)} OFF`}
                    </span>
                  </div>
                ) : null}
                <span className="font-display text-2xl">
                  {formatMinor(hasOffer && cycle.offer ? cycle.offer.effectivePriceMinor : cycle.priceMinor, cycle.currency)}
                </span>
                <span className={`text-[11.5px] ${isFeatured ? "text-paper/70" : "text-mute"}`}>
                  per {cycle.billingPeriod.toLowerCase()} · {cycle.durationDays} days
                </span>
              </div>

              {plan.description ? (
                <p className={`text-[12px] ${isFeatured ? "text-paper/70" : "text-mute"}`}>{plan.description}</p>
              ) : null}

              <ul className={`flex flex-col border-b-[1.5px] text-[12.5px] ${isFeatured ? "border-paper/25" : "border-line"}`}>
                <Limit label="Branches" value={cycle.maxBranches} isFeatured={isFeatured} />
                <Limit label="Members" value={cycle.maxMembers} isFeatured={isFeatured} />
                <Limit label="Staff logins" value={cycle.maxStaff} isFeatured={isFeatured} />
              </ul>

              {plan.features.length > 0 ? (
                <ul className="flex flex-1 flex-col gap-1.5 text-[12px]">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-1.5 leading-snug">
                      <span aria-hidden className={`mt-[3px] ${isFeatured ? "text-hi" : "text-accent"}`}>
                        ✓
                      </span>
                      <span className={isFeatured ? "text-paper" : "text-ink"}>{feature}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              <PlanCheckoutButton
                cycleId={cycle.id}
                label={mode === "onboarding" ? "Choose this plan" : isCurrent ? "Renew" : "Choose"}
                variant={mode === "onboarding" || isCurrent || isFeatured ? "primary" : "secondary"}
                activatedHref={mode === "onboarding" ? "/dashboard" : undefined}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Limit({
  label,
  value,
  isFeatured,
}: {
  label: string;
  value: number | null;
  isFeatured: boolean;
}) {
  return (
    <li
      className={`flex items-center justify-between gap-2 border-t-[1.5px] py-2.5 ${
        isFeatured ? "border-paper/25" : "border-line"
      }`}
    >
      <span className={isFeatured ? "text-paper/70" : "text-mute"}>{label}</span>
      <span className="font-bold">{value === null ? "Unlimited" : value}</span>
    </li>
  );
}
