"use client";

import { useMemo, useState } from "react";
import { formatMinor } from "@/core/money/format";
import type { PlatformPackage } from "@/features/billing/queries";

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
 * for whichever period is toggled, replacing what used to be a separate
 * standalone "Pro annual" card sitting alongside the three monthly ones.
 *
 * Toggling is purely a display choice over the already-fetched `packages` —
 * no extra fetch, since the yearly variant of every tier is already in the
 * same active-packages list (see PlatformPackage/listActivePackages).
 */
export function PackagePicker({
  packages,
  currentPackageId,
  renderAction,
}: {
  packages: PlatformPackage[];
  /** Only the dashboard billing page passes this — highlights the tier the
   * org is currently subscribed to. Onboarding has no subscription yet. */
  currentPackageId?: string | null;
  renderAction: (pkg: PlatformPackage, isCurrent: boolean) => React.ReactNode;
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

  return (
    <div className="flex flex-col gap-4">
      {hasYearlyOption ? (
        <div className="mx-auto flex items-center gap-1 border-[1.5px] border-ink p-1">
          {(["monthly", "yearly"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`flex items-center gap-1.5 px-4 py-1.5 text-[12px] font-bold transition ${
                period === p ? "bg-ink text-paper" : "text-ink"
              }`}
            >
              {p === "monthly" ? "Monthly" : "Yearly"}
              {p === "yearly" && savingsPercent ? (
                <span
                  className={`px-1 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.08em] ${
                    period === "yearly" ? "bg-paper text-ink" : "bg-accent text-on-accent"
                  }`}
                >
                  Save {savingsPercent}%
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 md:grid md:grid-cols-3">
        {tiers.map((tier) => {
          const p = tier[period] ?? tier.monthly ?? tier.yearly;
          if (!p) return null;
          const isCurrent = currentPackageId != null && currentPackageId === p.id;
          return (
            <div
              key={tierKeyOf(p.code)}
              className={`flex h-full flex-col gap-3 border-[1.5px] p-3.5 ${isCurrent ? "border-ink" : "border-line"}`}
            >
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-base">{p.name}</span>
                  {isCurrent ? (
                    <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                      Current
                    </span>
                  ) : null}
                </div>
                <span className="font-display text-xl">{formatMinor(p.priceMinor, p.currency)}</span>
                <span className="text-[11.5px] text-mute">
                  per {p.billingPeriod === "yearly" ? "year" : "month"} · {p.durationDays} days
                </span>
              </div>

              {p.description ? <p className="text-[12px] text-mute">{p.description}</p> : null}

              <ul className="flex flex-col gap-1 border-b-[1.5px] border-line pb-3 text-[12px]">
                <Limit label="Branches" value={p.maxBranches} />
                <Limit label="Members" value={p.maxMembers} />
                <Limit label="Staff logins" value={p.maxStaff} />
              </ul>

              {p.features.length > 0 ? (
                <ul className="flex flex-1 flex-col gap-1.5 text-[12px]">
                  {p.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-1.5 leading-snug">
                      <span aria-hidden className="mt-[3px] text-accent">
                        ✓
                      </span>
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {renderAction(p, isCurrent)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Limit({ label, value }: { label: string; value: number | null }) {
  return (
    <li className="flex items-center justify-between gap-2">
      <span className="text-mute">{label}</span>
      <span className="font-bold">{value === null ? "Unlimited" : value}</span>
    </li>
  );
}
