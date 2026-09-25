import type { LeadRow } from "./queries";

/**
 * Whether a lead is due a follow-up today or overdue — the exact predicate
 * `countLeadFollowUpsDue` runs in SQL (`leads_followup_idx`'s own shape:
 * `follow_up_date` set, not yet completed, on or before today, and not a
 * closed outcome). Kept here as the one JS mirror of that filter so the
 * Overview alert's count and the Leads page's own "Due a follow-up" filter
 * can never disagree about which leads that means — see `LeadsBoard.tsx`.
 */
export function isFollowUpDue(
  lead: Pick<LeadRow, "follow_up_date" | "follow_up_completed_at" | "status">,
  todayIso: string,
): boolean {
  return (
    Boolean(lead.follow_up_date) &&
    !lead.follow_up_completed_at &&
    lead.follow_up_date! <= todayIso &&
    lead.status !== "converted" &&
    lead.status !== "lost"
  );
}
