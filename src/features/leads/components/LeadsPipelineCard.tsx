import Link from "next/link";
import type { LeadsPipelineSnapshot } from "@/features/leads/queries";

/**
 * Overview's "Leads pipeline" card — "is anything in track" at a glance,
 * same thin-summary-links-to-the-real-screen shape as `PlanUsageCompact`/
 * `CollectedCard`. Deliberately shows the *active* pipeline stages (New,
 * Contacted, Follow-up, Trial) rather than the full lifetime KpiBand the
 * Leads page itself already has (Total/Converted/Lost/Conversion) — this
 * card answers "what's currently moving", that one answers "how has this
 * gym done overall".
 *
 * Rendered above the "No members yet" gate on Overview, not inside it — a
 * gym commonly works leads before its first member exists, same reasoning
 * `OverviewAlerts` already documents for itself.
 */
export function LeadsPipelineCard({
  snapshot,
  href,
}: {
  snapshot: LeadsPipelineSnapshot;
  href: string;
}) {
  const stages: { label: string; value: number; tone?: string }[] = [
    { label: "New", value: snapshot.new, tone: snapshot.new > 0 ? "text-accent" : undefined },
    { label: "Contacted", value: snapshot.contacted },
    { label: "Follow-up", value: snapshot.followUp, tone: snapshot.followUp > 0 ? "text-accent" : undefined },
    { label: "Trial visit", value: snapshot.trial },
  ];

  return (
    <Link
      href={href}
      className="flex flex-col gap-3 border-[1.5px] border-line p-3.5 transition-colors hover:border-ink"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">Leads pipeline</span>
        <span className="text-[10.5px] font-bold text-accent">View all →</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 sm:grid-cols-4">
        {stages.map((s) => (
          <div key={s.label} className="flex flex-col gap-0.5">
            <span className={`font-display text-[19px] leading-none tracking-[-0.02em] ${s.tone ?? ""}`}>
              {s.value}
            </span>
            <span className="text-[9px] font-bold uppercase leading-tight tracking-[0.08em] text-mute">
              {s.label}
            </span>
          </div>
        ))}
      </div>
      {snapshot.converted > 0 ? (
        <p className="text-[10.5px] text-mute">
          {snapshot.conversionRate}% conversion rate · {snapshot.converted} converted overall
        </p>
      ) : null}
    </Link>
  );
}
