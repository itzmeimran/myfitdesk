import Link from "next/link";
import { usageTone, type PlanUsage, type ResourceUsage } from "@/features/billing/plan-usage";

function dotClass(tone: "neutral" | "warn" | "stop"): string {
  if (tone === "stop") return "bg-accent";
  if (tone === "warn") return "bg-accent/60";
  return "bg-ink";
}

/** "72 / 100" for a capped resource, or a plain count plus a small
 * "Unlimited plan" note for an uncapped one — never "55 / Unlimited",
 * which reads like a fraction with a made-up denominator (section 7). */
function valueParts(usage: ResourceUsage, unit: string): { primary: string; secondary?: string } {
  if (usage.limit === null) {
    return { primary: `${usage.used} ${unit}`, secondary: "Unlimited plan" };
  }
  return { primary: `${usage.used} / ${usage.limit}` };
}

/**
 * Overview's compact plan-usage summary — linking through to the
 * Subscription page for the real detail (PlanUsagePanel). Deliberately
 * thin: Part 5 of this feature's own spec is explicit that Overview
 * shouldn't duplicate a large amount of what Subscription already shows,
 * so this exists only to answer "is anything here worth a look" at a
 * glance — a coloured dot per row rather than a second set of bars.
 *
 * **Usage only, not validity** (section 7). This used to carry a third
 * "Trial"/"Validity" row duplicating exactly what the header's own
 * `SubscriptionStatusPill` already says on every screen — mixing "how much
 * of the plan is used" with "how long until it needs renewing" under one
 * "Plan usage" heading. That row is gone; the header pill is the single
 * place trial/subscription status lives now, so the two can't say two
 * different things about the same account.
 *
 * Owner-only (plan/subscription data, same rule as everywhere else — see
 * canSeeFinancialReports's neighbours) and further gated by this viewer's
 * own `show_plan_usage_widget` preference (user_preferences, migration
 * 0057) — both checks happen at the call site, not in here.
 */
export function PlanUsageCompact({ usage }: { usage: PlanUsage }) {
  const rows: { label: string; tone: "neutral" | "warn" | "stop"; primary: string; secondary?: string }[] = [
    { label: "Members", tone: usageTone(usage.members.level), ...valueParts(usage.members, "members") },
    { label: "Staff", tone: usageTone(usage.staff.level), ...valueParts(usage.staff, "staff") },
  ];

  return (
    <Link
      href="/dashboard/billing"
      className="flex flex-col gap-2.5 border-[1.5px] border-line p-3.5 transition hover:border-ink"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">Plan usage</span>
        <span className="text-[10.5px] font-bold text-accent">Details →</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-2 text-[11.5px]">
            <span className="flex items-center gap-1.5 font-bold text-ink">
              <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${dotClass(r.tone)}`} aria-hidden />
              {r.label}
            </span>
            <span className="flex flex-col items-end gap-0">
              <span className="font-medium text-mute">{r.primary}</span>
              {r.secondary ? <span className="text-[9.5px] text-mute">{r.secondary}</span> : null}
            </span>
          </div>
        ))}
      </div>
    </Link>
  );
}
