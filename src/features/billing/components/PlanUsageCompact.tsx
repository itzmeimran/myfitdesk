import Link from "next/link";
import { resourceValueLabel, type PlanUsage } from "@/features/billing/plan-usage";
import { usageTone } from "@/features/billing/plan-usage";

function dotClass(tone: "neutral" | "warn" | "stop"): string {
  if (tone === "stop") return "bg-accent";
  if (tone === "warn") return "bg-accent/60";
  return "bg-ink";
}

/**
 * Overview's compact plan-usage summary — three lines, no bars, linking
 * through to the Subscription page for the real detail (PlanUsagePanel).
 * Deliberately thin: Part 5 of this feature's own spec is explicit that
 * Overview shouldn't duplicate a large amount of what Subscription already
 * shows, so this exists only to answer "is anything here worth a look"
 * at a glance — a coloured dot per row rather than a second set of bars.
 *
 * Owner-only (plan/subscription data, same rule as everywhere else — see
 * canSeeFinancialReports's neighbours) and further gated by this viewer's
 * own `show_plan_usage_widget` preference (user_preferences, migration
 * 0057) — both checks happen at the call site, not in here.
 */
export function PlanUsageCompact({ usage }: { usage: PlanUsage }) {
  const rows: { label: string; value: string; tone: "neutral" | "warn" | "stop" }[] = [
    { label: "Members", value: resourceValueLabel(usage.members), tone: usageTone(usage.members.level) },
    { label: "Staff", value: resourceValueLabel(usage.staff), tone: usageTone(usage.staff.level) },
    {
      label: usage.validity.kind === "trial" ? "Trial" : "Validity",
      value: usage.validity.detail,
      tone: usageTone(usage.validity.level),
    },
  ];

  return (
    <Link
      href="/dashboard/billing"
      className="flex flex-col gap-2.5 border-[1.5px] border-line p-3.5 transition hover:border-ink"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9px] font-bold uppercase tracking-[0.13em] text-mute">Plan usage</span>
        <span className="text-[10.5px] font-bold text-accent">Details →</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-2 text-[11.5px]">
            <span className="flex items-center gap-1.5 font-bold text-ink">
              <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${dotClass(r.tone)}`} aria-hidden />
              {r.label}
            </span>
            <span className="font-medium text-mute">{r.value}</span>
          </div>
        ))}
      </div>
    </Link>
  );
}
