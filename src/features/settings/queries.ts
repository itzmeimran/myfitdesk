import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

export type NotificationPreferences = {
  renewalRemindersEnabled: boolean;
  paymentRemindersEnabled: boolean;
  weeklyDigestEnabled: boolean;
  defaultChannel: "WhatsApp" | "SMS";
  /** When the reminders cron last got as far as this organization
   * (migration 0048). Null means it has never run for this gym — which,
   * with reminders switched on, is the failure audit M-11 says nobody
   * could see. */
  remindersLastRunAt: string | null;
};

const DEFAULT_PREFERENCES: NotificationPreferences = {
  renewalRemindersEnabled: false,
  paymentRemindersEnabled: false,
  weeklyDigestEnabled: false,
  defaultChannel: "WhatsApp",
  remindersLastRunAt: null,
};

// No row means the organization has never saved preferences yet — that's
// not an error, it's just "everything off" (the column defaults anyway).
export async function getNotificationPreferences(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<NotificationPreferences> {
  const { data, error } = await supabase
    .from("notification_preferences")
    .select("*")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    // migration 0003 may not be applied yet on this deployment. Degrade to
    // defaults rather than crashing the whole Settings page over a feature
    // that just isn't provisioned.
    if (isMissingTableError(error)) {
      return DEFAULT_PREFERENCES;
    }
    throw new Error(`Failed to load reminder preferences: ${error.message}`);
  }

  if (!data) {
    return DEFAULT_PREFERENCES;
  }

  return {
    renewalRemindersEnabled: data.renewal_reminders_enabled,
    paymentRemindersEnabled: data.payment_reminders_enabled,
    weeklyDigestEnabled: data.weekly_digest_enabled,
    defaultChannel: data.default_channel,
    // Pre-0048 deployments have no such column; PostgREST simply omits it
    // from the row rather than erroring on a `select *`.
    remindersLastRunAt: data.reminders_last_run_at ?? null,
  };
}

export type ReminderDispatchFailure = {
  id: string;
  kind: "membership_renewal_reminder" | "membership_expired";
  dueDate: string;
  recipient: string | null;
  errorMessage: string | null;
  createdAt: string;
};

/**
 * The most recent reminder emails that failed to send, for the owner-facing
 * "reminder activity" block on Settings.
 *
 * This is the other half of audit finding M-11: individual failures were
 * written to email_log, which has no screen, so a gym whose reminders had
 * silently stopped working had no way to find out. reminder_dispatches
 * (migration 0048) is owner-readable by RLS specifically so this query
 * needs no privileged path.
 */
export async function listRecentReminderFailures(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  limit = 5,
): Promise<ReminderDispatchFailure[]> {
  const { data, error } = await supabase
    .from("reminder_dispatches")
    .select("id, kind, due_date, recipient, error_message, created_at")
    .eq("organization_id", organizationId)
    .eq("status", "failed")
    .order("created_at", { ascending: false })
    .limit(limit);

  // Migration 0048 may not be applied yet — an empty list is the honest
  // answer, and never a reason to take the Settings page down.
  if (error) return [];

  return (data ?? []).map((row) => ({
    id: row.id,
    kind: row.kind,
    dueDate: row.due_date,
    recipient: row.recipient,
    errorMessage: row.error_message,
    createdAt: row.created_at,
  }));
}
