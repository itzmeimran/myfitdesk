import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type LeadActivityType =
  | "created"
  | "edited"
  | "status_changed"
  | "follow_up_scheduled"
  | "follow_up_completed"
  | "follow_up_rescheduled"
  | "message_sent"
  | "marked_lost"
  | "converted";

/**
 * Appends one row to the lead's activity timeline (migration 0080).
 * Best-effort: a failed timeline write must never fail — or roll back — the
 * mutation it's describing, so every call site fires this after its own
 * write has already succeeded and doesn't await a rollback on error, same
 * reasoning as this app's other non-critical side effects (avatar cleanup,
 * a WhatsApp send record).
 */
export async function logLeadActivity(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    branchId: string;
    leadId: string;
    activityType: LeadActivityType;
    description: string;
    metadata?: Record<string, unknown>;
    createdBy: string;
  },
): Promise<void> {
  const { error } = await supabase.from("lead_activities").insert({
    organization_id: params.organizationId,
    branch_id: params.branchId,
    lead_id: params.leadId,
    activity_type: params.activityType,
    description: params.description,
    metadata: params.metadata ?? {},
    created_by: params.createdBy,
  });
  if (error) console.error("Failed to log lead activity:", error.message);
}
