"use client";

import { useMemo, useState } from "react";
import { formatMinor } from "@/core/money/format";
import type { PlatformPackage } from "@/features/billing/queries";
import { BillingCheckoutButton } from "@/features/billing/components/BillingCheckoutButton";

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
 * for whichever period is toggled. Visual layout follows the "Pricing
 * Cards" design (Claude Design project cc080fd1) — a single bordered grid
 * on desktop with the middle tier ink-highlighted as "Recommended" — but
 * NOT that design's separate static "Pro annual" card (superseded by this
 * toggle, per owner decision) and NOT its ✓/— feature comparison (every
 * tier's `features` list is deliberately identical, migration 0031 — only
 * the limits table actually differs between tiers, so every feature here
 * always shows ✓, never a fabricated "not included" dash).
 *
 * Toggling is purely a display choice over the already-fetched `packages` —
 * no extra fetch, since the yearly variant of every tier is already in the
 * same active-packages list (see PlatformPackage/listActivePackages).
 */
export function PackagePicker({
  packages,
  currentPackageId,
  mode = "billing",
}: {
  packages: PlatformPackage[];
  /** Only the dashboard billing page passes this — highlights the tier the
   * org is currently subscribed to. Onboarding has no subscription yet. */
  currentPackageId?: string | null;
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
  // recommended one. Falls back to the middle position if no tier is named
  // "Growth", so this still makes sense for a catalogue that doesn't have
  // that tier at all.
  const namedFeaturedIndex = tiers.findIndex((t) => (t.monthly ?? t.yearly)?.name.toLowerCase() === "growth");
  const featuredIndex =
    namedFeaturedIndex !== -1 ? namedFeaturedIndex : tiers.length > 0 ? Math.floor((tiers.length - 1) / 2) : -1;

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
        <div className="mx-auto flex items-center gap-[3px] border-[1.5px] border-ink p-[3px]">
          {(["monthly", "yearly"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`px-4 py-1.5 text-[12px] font-bold transition ${
                period === p ? "bg-ink text-paper" : "bg-transparent text-mute"
              }`}
            >
              {p === "monthly" ? "Monthly" : `Yearly${savingsPercent ? ` · save ${savingsPercent}%` : ""}`}
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 md:grid md:grid-cols-3 md:gap-0 md:border-[1.5px] md:border-ink">
        {tiers.map((tier, index) => {
          const p = tier[period] ?? tier.monthly ?? tier.yearly;
          if (!p) return null;
          const isCurrent = currentPackageId != null && currentPackageId === p.id;
          const isFeatured = index === featuredIndex;
          return (
            <div
              key={tierKeyOf(p.code)}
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
                    {p.name}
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
                <span className="font-display text-2xl">{formatMinor(p.priceMinor, p.currency)}</span>
                <span className={`text-[11.5px] ${isFeatured ? "text-paper/70" : "text-mute"}`}>
                  per {p.billingPeriod === "yearly" ? "year" : "month"} · {p.durationDays} days
                </span>
              </div>

              {p.description ? (
                <p className={`text-[12px] ${isFeatured ? "text-paper/70" : "text-mute"}`}>{p.description}</p>
              ) : null}

              <ul className={`flex flex-col border-b-[1.5px] text-[12.5px] ${isFeatured ? "border-paper/25" : "border-line"}`}>
                <Limit label="Branches" value={p.maxBranches} isFeatured={isFeatured} />
                <Limit label="Members" value={p.maxMembers} isFeatured={isFeatured} />
                <Limit label="Staff logins" value={p.maxStaff} isFeatured={isFeatured} />
              </ul>

              {p.features.length > 0 ? (
                <ul className="flex flex-1 flex-col gap-1.5 text-[12px]">
                  {p.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-1.5 leading-snug">
                      <span aria-hidden className={`mt-[3px] ${isFeatured ? "text-hi" : "text-accent"}`}>
                        ✓
                      </span>
                      <span className={isFeatured ? "text-paper" : "text-ink"}>{feature}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              <BillingCheckoutButton
                packageId={p.id}
                label={mode === "onboarding" ? "Choose this package" : isCurrent ? "Renew" : "Choose"}
                // The featured card's background is ink, so an outline
                // button would be invisible on it — it always gets the
                // solid fill, as does the tier the org is already on.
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
