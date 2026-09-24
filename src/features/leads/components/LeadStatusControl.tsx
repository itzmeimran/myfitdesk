"use client";

import { useState } from "react";
import { updateLeadStatus } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { LostReasonSheet } from "./LostReasonSheet";
import { statusPillClass } from "@/core/ui/status-style";
import { LEAD_STATUS_LABEL } from "../labels";
import type { LeadStatus } from "../queries";

const STATUSES: Exclude<LeadStatus, "converted" | "lost">[] = ["new", "contacted", "follow_up", "trial"];

/** Every status but "converted" (only ever set by ConvertLeadSheet, which
 * links the new member at the same time) and "lost" (only ever set by
 * LostReasonSheet, which asks why first). */
export function LeadStatusControl({ leadId, status }: { leadId: string; status: LeadStatus }) {
  const [lostOpen, setLostOpen] = useState(false);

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
        <form key={s} action={updateLeadStatus}>
          <input type="hidden" name="leadId" value={leadId} />
          <input type="hidden" name="status" value={s} />
          <SubmitButton
            pendingLabel="…"
            className={`min-h-[36px] px-2.5 text-[10.5px] font-bold uppercase tracking-[0.06em] transition-colors ${
              status === s ? "border-[1.5px] border-ink bg-ink text-paper" : "border-[1.5px] border-line text-mute hover:border-ink hover:text-ink"
            }`}
          >
            {LEAD_STATUS_LABEL[s]}
          </SubmitButton>
        </form>
      ))}
      <button
        type="button"
        onClick={() => setLostOpen(true)}
        className={`press-scale min-h-[36px] px-2.5 text-[10.5px] font-bold uppercase tracking-[0.06em] transition-colors ${
          status === "lost" ? "border-[1.5px] border-ink bg-ink text-paper" : "border-[1.5px] border-line text-mute hover:border-ink hover:text-ink"
        }`}
      >
        Lost
      </button>
      <LostReasonSheet leadId={leadId} open={lostOpen} onClose={() => setLostOpen(false)} />
    </div>
  );
}
