"use client";

import type { PlanRow, PlanGroupRow } from "../queries";
import { EditPlanSheet } from "./EditPlanSheet";
import { PlanActionsMenu } from "./PlanActionsMenu";
import { formatMinorTrimmed } from "@/core/money/format";

/** ACTIVE gets the app's own accent fill so it reads at a glance without
 * introducing a new colour; ARCHIVED stays the quiet sand pill every other
 * archived/inactive state in this app already uses
 * (`@/core/ui/status-style`'s own "archived" case). Kept local to this card
 * rather than folded into the shared `statusPillClass` — that helper backs
 * payment/subscription/invite statuses across the whole app, and giving
 * "active" a bold fill everywhere it's used would ripple well past Plans. */
function planBadgeClass(archived: boolean): string {
  return archived ? "bg-sand text-mute" : "bg-accent text-paper";
}

export function PlanCard({
  plan,
  groups,
  members,
  isOwner,
}: {
  plan: PlanRow;
  groups: PlanGroupRow[];
  members: number;
  isOwner: boolean;
}) {
  const archived = plan.status === "archived";

  return (
    <div className={`flex flex-col gap-3 border-[1.5px] border-line p-3.5 ${archived ? "opacity-70" : ""}`}>
      <div className="flex items-start justify-between gap-2.5">
        <span className="min-w-0 break-words text-[13.5px] font-bold leading-snug line-clamp-2">{plan.name}</span>
        <span
          className={`flex flex-shrink-0 items-center px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${planBadgeClass(archived)}`}
        >
          {plan.status}
        </span>
      </div>

      <div className="flex flex-col gap-0.5">
        <span className="font-display text-[21px] leading-none tracking-[-0.02em]">
          {formatMinorTrimmed(plan.list_price_minor, plan.currency)}
        </span>
        <span className="text-[11px] text-mute">
          {plan.duration_days} day{plan.duration_days === 1 ? "" : "s"}
        </span>
      </div>

      <span className="text-[11px] text-mute">
        {members} active member{members === 1 ? "" : "s"}
      </span>

      {isOwner ? (
        <div className="flex items-center gap-2">
          <EditPlanSheet
            planId={plan.id}
            groups={groups}
            groupId={plan.group_id}
            name={plan.name}
            durationDays={plan.duration_days}
            priceRupees={(plan.list_price_minor / 100).toFixed(2)}
            gstEnabled={plan.gst_enabled}
            gstPercent={plan.gst_percent !== null ? String(plan.gst_percent) : ""}
          />
          <PlanActionsMenu planId={plan.id} planName={plan.name} archived={archived} />
        </div>
      ) : null}
    </div>
  );
}
