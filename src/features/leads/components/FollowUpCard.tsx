"use client";
import { Button } from "@/components/Button";
import { DatePicker } from "@/components/DatePicker";


import { useState } from "react";
import { completeFollowUp, scheduleFollowUp } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { WarningIcon, ConfirmIcon, RenewIcon, CalendarIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { formatIsoDateForDisplay, todayIsoDate } from "@/core/dates/add-days";
import type { LeadRow } from "../queries";

function daysBetween(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00Z`).getTime();
  const to = new Date(`${toIso}T00:00:00Z`).getTime();
  return Math.round((to - from) / 86_400_000);
}

/**
 * Phase 4: turns the follow-up date — previously just a plain field on the
 * edit form — into a real workflow: complete it, reschedule it, and a
 * subtle (not alarm-red, matching this app's existing "needs attention"
 * accent tier — see `statusPillClass`) overdue callout when it's passed
 * and nobody's actioned it.
 */
export function FollowUpCard({ lead, todayIso = todayIsoDate() }: { lead: LeadRow; todayIso?: string }) {
  const [rescheduling, setRescheduling] = useState(false);

  if (lead.status === "converted" || lead.status === "lost") return null;

  const isCompleted = Boolean(lead.follow_up_completed_at);
  const overdueDays =
    lead.follow_up_date && !isCompleted && lead.follow_up_date < todayIso
      ? daysBetween(lead.follow_up_date, todayIso)
      : 0;

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarIcon size={ICON_SIZE.button} aria-hidden className="text-mute" />
          {lead.follow_up_date ? (
            <div className="flex flex-col gap-0.5">
              <span className="text-[12.5px] font-bold">
                Follow-up {formatIsoDateForDisplay(lead.follow_up_date)}
              </span>
              {isCompleted ? (
                <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute">Completed</span>
              ) : overdueDays > 0 ? (
                <span className="flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-accent">
                  <WarningIcon size={11} aria-hidden />
                  Follow-up overdue · {overdueDays} day{overdueDays === 1 ? "" : "s"}
                </span>
              ) : null}
            </div>
          ) : (
            <span className="text-[12.5px] font-bold text-mute">No follow-up scheduled</span>
          )}
        </div>

        {lead.follow_up_date && !isCompleted ? (
          <div className="flex flex-shrink-0 gap-1.5">
            <form action={completeFollowUp}>
              <input type="hidden" name="leadId" value={lead.id} />
              <SubmitButton variant="secondary" size="sm" icon={ConfirmIcon} pendingLabel="…">
                Mark complete
              </SubmitButton>
            </form>
            <Button variant="secondary" size="sm" icon={RenewIcon} onClick={() => setRescheduling((v) => !v)}>
              Reschedule
            </Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" icon={RenewIcon} onClick={() => setRescheduling((v) => !v)}>
            {lead.follow_up_date ? "Reschedule" : "Schedule"}
          </Button>
        )}
      </div>

      {rescheduling ? (
        <form
          action={scheduleFollowUp}
          onSubmit={() => setRescheduling(false)}
          className="flex flex-wrap items-center gap-2 border-t-[1.5px] border-line pt-3"
        >
          <input type="hidden" name="leadId" value={lead.id} />
          <DatePicker name="followUpDate"
required
defaultValue={lead.follow_up_date ?? todayIso}
ariaLabel={"followUpDate"}
size="field" />
          <SubmitButton variant="primary" size="sm" icon={ConfirmIcon} pendingLabel="Saving…">
            Confirm date
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
