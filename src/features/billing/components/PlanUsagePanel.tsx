import { PlanUsageBar } from "@/features/billing/components/PlanUsageBar";
import { resourceValueLabel, resourceSublabel, type PlanUsage } from "@/features/billing/plan-usage";

/**
 * The detailed "Plan Usage" section on `/dashboard/billing` — Members,
 * Staff, and subscription/trial validity, each as a labelled bar. This is
 * the one place the full picture lives; Overview only ever gets the compact
 * three-line summary (see PlanUsageCompact) so the two don't duplicate the
 * same numbers in two layouts.
 */
export function PlanUsagePanel({ usage }: { usage: PlanUsage }) {
  const validityValueLabel =
    usage.validity.kind === "trial" ? `Trial · ${usage.validity.detail}` : usage.validity.detail;

  return (
    <section className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Plan usage</span>

      <PlanUsageBar
        label="Members"
        valueLabel={resourceValueLabel(usage.members)}
        percent={usage.members.percent}
        level={usage.members.level}
        sublabel={resourceSublabel(usage.members)}
      />

      <PlanUsageBar
        label="Staff"
        valueLabel={resourceValueLabel(usage.staff)}
        percent={usage.staff.percent}
        level={usage.staff.level}
        sublabel={resourceSublabel(usage.staff)}
      />

      <PlanUsageBar
        label={usage.validity.kind === "trial" ? "Trial" : "Subscription validity"}
        valueLabel={validityValueLabel}
        percent={null}
        level={usage.validity.level}
      />

      {usage.members.level === "over" || usage.staff.level === "over" ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          You&apos;re past your package&apos;s limit on {usage.members.level === "over" && usage.staff.level === "over" ? "members and staff" : usage.members.level === "over" ? "members" : "staff"}. Existing records are unaffected, but adding more is paused until you upgrade.
        </p>
      ) : null}
    </section>
  );
}
