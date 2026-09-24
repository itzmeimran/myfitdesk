import type { LeadRow } from "./queries";

/**
 * Every human-readable label the Leads module shows, in one place — was
 * previously a `SOURCE_LABEL` copy-pasted between `LeadsBoard` and
 * `LeadDetailView`, which is exactly the kind of drift this file exists to
 * prevent.
 *
 * `status`'s stored value is still the bare enum from migration 0058
 * (`'trial'`, not `'trial_visit'`) — renaming the column value would mean
 * rewriting every existing row and every place that already compares
 * against it. Only the *display* label changes, here, to "Trial Visit" —
 * disambiguating it from the unrelated MyFitDesk subscription trial shown
 * in the dashboard header.
 */
export const LEAD_STATUS_LABEL: Record<LeadRow["status"], string> = {
  new: "New",
  contacted: "Contacted",
  follow_up: "Follow-up",
  trial: "Trial Visit",
  converted: "Converted",
  lost: "Lost",
};

export const LEAD_SOURCE_LABEL: Record<LeadRow["source"], string> = {
  walk_in: "Walk-in",
  instagram: "Instagram",
  facebook: "Facebook",
  website: "Website",
  whatsapp: "WhatsApp",
  referral: "Referral",
  advertisement: "Advertisement",
  other: "Other",
};

export const LOST_REASONS = [
  { value: "too_expensive", label: "Too expensive" },
  { value: "joined_another_gym", label: "Joined another gym" },
  { value: "not_interested", label: "Not interested" },
  { value: "no_response", label: "No response" },
  { value: "location_issue", label: "Location issue" },
  { value: "timing_issue", label: "Timing issue" },
  { value: "other", label: "Other" },
] as const;

export type LostReasonValue = (typeof LOST_REASONS)[number]["value"];

export function lostReasonLabel(reason: string | null): string | null {
  if (!reason) return null;
  return LOST_REASONS.find((r) => r.value === reason)?.label ?? reason;
}
