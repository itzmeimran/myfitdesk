import { formatTimestamp } from "@/features/audit-log/describe";
import { SectionHeading } from "@/components/SectionHeading";
import type { LeadActivityRow } from "../queries";

/** Phase 3: the lead's own chronological event log — reads `lead_activities`
 * (migration 0080), written alongside every mutation in actions.ts. Newest
 * first, matching `/dashboard/audit-log`'s own convention for the same kind
 * of per-record feed. */
export function LeadActivityTimeline({ activities }: { activities: LeadActivityRow[] }) {
  if (activities.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading label="Activity" />
      <ol className="flex flex-col gap-0">
        {activities.map((a, i) => (
          <li key={a.id} className="relative flex gap-3 pb-4 pl-4 last:pb-0">
            {i < activities.length - 1 ? (
              <span className="absolute bottom-0 left-[3px] top-2 w-px bg-line" aria-hidden />
            ) : null}
            <span className="absolute left-0 top-1.5 h-[7px] w-[7px] flex-shrink-0 bg-ink" aria-hidden />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute">
                {formatTimestamp(a.created_at)}
              </span>
              <span className="text-[12.5px] leading-snug text-ink">{a.description}</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
