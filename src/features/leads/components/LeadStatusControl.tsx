"use client";

import { useState } from "react";
import { updateLeadStatus } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { Button } from "@/components/Button";
import { AddIcon, CalendarIcon, CallIcon, NotificationsIcon, RejectIcon, type IconType } from "@/core/ui/icons";
import { LostReasonSheet } from "./LostReasonSheet";
import { statusPillClass } from "@/core/ui/status-style";
import { LEAD_STATUS_LABEL } from "../labels";
import type { LeadStatus } from "../queries";

const STATUSES: Exclude<LeadStatus, "converted" | "lost">[] = ["new", "contacted", "follow_up", "trial"];

/** The icon that matches each status's wording. */
const STATUS_ICON: Record<Exclude<LeadStatus, "converted">, IconType> = {
  new: AddIcon,
  contacted: CallIcon,
  follow_up: NotificationsIcon,
  trial: CalendarIcon,
  lost: RejectIcon,
};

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
            variant={status === s ? "primary" : "secondary"}
            size="sm"
            icon={STATUS_ICON[s]}
            pressed={status === s}
            pendingLabel="…"
          >
            {LEAD_STATUS_LABEL[s]}
          </SubmitButton>
        </form>
      ))}
      <Button
        variant={status === "lost" ? "primary" : "secondary"}
        size="sm"
        icon={STATUS_ICON.lost}
        aria-pressed={status === "lost"}
        onClick={() => setLostOpen(true)}
      >
        Lost
      </Button>
      <LostReasonSheet leadId={leadId} open={lostOpen} onClose={() => setLostOpen(false)} />
    </div>
  );
}
