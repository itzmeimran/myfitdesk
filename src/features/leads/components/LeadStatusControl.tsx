"use client";

import { updateLeadStatus } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { statusPillClass } from "@/core/ui/status-style";
import type { LeadStatus } from "../queries";

const STATUSES: { value: Exclude<LeadStatus, "converted">; label: string }[] = [
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "follow_up", label: "Follow-up" },
  { value: "trial", label: "Trial" },
  { value: "lost", label: "Lost" },
];

/** Every status but "converted" — that one only ever happens through
 * ConvertLeadSheet, which links the new member at the same time. */
export function LeadStatusControl({ leadId, status }: { leadId: string; status: LeadStatus }) {
  if (status === "converted") {
    return (
      <span className={`inline-flex w-fit px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.1em] ${statusPillClass("converted")}`}>
        Converted
      </span>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {STATUSES.map((s) => (
        <form key={s.value} action={updateLeadStatus}>
          <input type="hidden" name="leadId" value={leadId} />
          <input type="hidden" name="status" value={s.value} />
          <SubmitButton
            pendingLabel="…"
            className={`press-scale min-h-[36px] px-2.5 text-[10.5px] font-bold uppercase tracking-[0.06em] transition-colors ${
              status === s.value ? "border-[1.5px] border-ink bg-ink text-paper" : "border-[1.5px] border-line text-mute hover:border-ink hover:text-ink"
            }`}
          >
            {s.label}
          </SubmitButton>
        </form>
      ))}
    </div>
  );
}
