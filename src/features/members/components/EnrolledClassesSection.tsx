import { formatMinor } from "@/core/money/format";
import { bookedStartDate, deriveMemberStatus, pickCurrentTerm } from "@/core/membership/status";
import { statusPillClass } from "@/core/ui/status-style";
import type { SubscriptionRow } from "@/features/subscriptions/queries";

function formatIsoDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * "Enrolled Classes" — every group this member currently holds a live term
 * in, side by side. Before Groups (migration 0067) a member could only ever
 * hold one live term at all, so this section is new: `no_overlapping_terms`
 * is now scoped per (member, group), so Main Gym + Zumba + Cardio can all
 * be live for the same member at once, each on its own timeline.
 *
 * One "current" term per group — the same `pickCurrentTerm` resolver the
 * primary membership card and the Members list already use, just run once
 * per group instead of once across all of them, so a group with a renewal
 * already booked still shows the term that's actually live today.
 */
export function EnrolledClassesSection({
  subscriptions,
  groupNames,
  todayIso,
}: {
  subscriptions: SubscriptionRow[];
  groupNames: Map<string, string>;
  todayIso: string;
}) {
  const byGroup = new Map<string, SubscriptionRow[]>();
  for (const s of subscriptions) {
    const list = byGroup.get(s.group_id);
    if (list) list.push(s);
    else byGroup.set(s.group_id, [s]);
  }

  const entries = [...byGroup.entries()]
    .map(([groupId, terms]) => ({
      groupId,
      groupName: groupNames.get(groupId) ?? "General",
      terms,
      current: pickCurrentTerm(terms, todayIso),
    }))
    // A group with nothing live/booked/lapsed to show (shouldn't really
    // happen — every row belongs to some group — is skipped defensively.
    .filter((e) => e.current !== null)
    .sort((a, b) => a.groupName.localeCompare(b.groupName));

  if (entries.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
        Enrolled classes
      </span>
      <div className="flex flex-col gap-2">
        {entries.map(({ groupId, groupName, terms, current }) => {
          const sub = current!;
          const status = deriveMemberStatus(terms, todayIso);
          const bookedStart = bookedStartDate(terms, todayIso);
          return (
            <div key={groupId} className="flex flex-col gap-1.5 border-[1.5px] border-line p-3.5">
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-accent">
                    {groupName}
                  </span>
                  <span className="truncate text-[13.5px] font-bold">{sub.plan_name_snapshot}</span>
                </div>
                <span
                  className={`flex-shrink-0 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(status)}`}
                >
                  {bookedStart ? `Starts ${formatIsoDate(bookedStart)}` : status}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11.5px] text-mute">
                <span>
                  {formatIsoDate(sub.start_date)} – {formatIsoDate(sub.end_date)}
                </span>
                <span className="font-bold text-ink">{formatMinor(sub.agreed_price_minor, sub.currency)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
