import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import type { DrainQueueSummary } from "./queue";

type Client = SupabaseClient<Database>;

/**
 * Best-effort writers for the Health section's "is this actually running"
 * signals (migration 0075). Every call swallows a missing-table/column error
 * silently (a deployment that hasn't applied 0075 yet just has nothing to
 * show) and logs, never throws, any other error — an observability write
 * must never be able to fail the cron run it's reporting on.
 */

export async function recordReminderScanForOrganization(
  supabase: Client,
  organizationId: string,
  queued: number,
  skipped: number,
): Promise<void> {
  const { error } = await supabase
    .from("whatsapp_integrations")
    .update({
      last_reminder_scan_at: new Date().toISOString(),
      last_reminder_queued: queued,
      last_reminder_skipped: skipped,
    })
    .eq("organization_id", organizationId);

  if (error && !isMissingColumnError(error) && !isMissingTableError(error)) {
    console.error(`Failed to record reminder-scan stats for org ${organizationId}`, error.message);
  }
}

async function upsertPlatformStatus(supabase: Client, patch: Record<string, unknown>): Promise<void> {
  const { error } = await supabase
    .from("whatsapp_platform_status")
    .upsert({ id: "singleton", ...patch, updated_at: new Date().toISOString() }, { onConflict: "id" });

  if (error && !isMissingColumnError(error) && !isMissingTableError(error)) {
    console.error("Failed to record WhatsApp platform status", error.message);
  }
}

export async function recordReminderCronRun(supabase: Client, organizationsConsidered: number): Promise<void> {
  await upsertPlatformStatus(supabase, {
    last_reminder_cron_at: new Date().toISOString(),
    last_reminder_cron_organizations: organizationsConsidered,
  });
}

export async function recordQueueDrain(supabase: Client, drain: DrainQueueSummary): Promise<void> {
  await upsertPlatformStatus(supabase, {
    last_queue_drain_at: new Date().toISOString(),
    last_queue_drain_sent: drain.sent,
    last_queue_drain_failed: drain.failed,
    last_queue_drain_skipped: drain.skipped,
    last_queue_drain_batches: drain.batches,
  });
}
