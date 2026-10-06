import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingColumnError, isMissingFunctionError, isMissingTableError } from "@/core/db/missing-table";
import type { DrainQueueSummary } from "./queue";

type Client = SupabaseClient<Database>;

/**
 * Best-effort writers for the Health section's "is this actually running"
 * signals (migration 0076). Every call swallows a missing-table/column error
 * silently (a deployment that hasn't applied 0076 yet just has nothing to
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
  if (drain.batches === 0) return;
  await upsertPlatformStatus(supabase, {
    last_queue_drain_at: new Date().toISOString(),
    last_queue_drain_sent: drain.sent,
    last_queue_drain_failed: drain.failed,
    last_queue_drain_skipped: drain.skipped,
    last_queue_drain_batches: drain.batches,
  });
}

export async function recordOwnerNotificationScan(
  supabase: Client,
  queued: number,
  skipped: number,
): Promise<void> {
  await upsertPlatformStatus(supabase, {
    last_owner_notification_scan_at: new Date().toISOString(),
    last_owner_notification_queued: queued,
    last_owner_notification_skipped: skipped,
  });
}

/**
 * Persists the outcome of the one Graph call (`POST /{waba_id}/subscribed_apps`)
 * that decides whether Meta will ever send this app a delivery-status
 * webhook for the managed sender at all (migration 0082). Previously this
 * outcome only reached a `console.error` — invisible from the dashboard, so
 * "Webhook: no events yet" on the Health panel couldn't tell an admin
 * whether Meta had never been asked, was asked and refused, or accepted the
 * subscription but simply has nowhere configured to send events (the App
 * Dashboard's own Webhook Callback URL/Verify Token, a separate step this
 * call cannot perform). Called from every managed send attempt
 * (messaging-service.ts, queue.ts) right after `subscribeAppToWaba`
 * resolves or rejects — success clears any previously recorded error, so a
 * transient failure that later succeeds doesn't keep pointing at a stale
 * problem.
 *
 * Deliberately NOT `upsertPlatformStatus` (a plain client-side upsert) like
 * every other writer above — those are only ever called from the cron
 * routes' service-role client, which is why 0076 gave this table no
 * insert/update policy for any client role at all. This one is different:
 * the most important caller is the single/auto-receipt send path
 * (messaging-service.ts's sendWhatsAppMessage, reached from
 * recordPaymentCore/confirmPayment's `after()`), which runs with the
 * signed-in owner/staff's own RLS-scoped client — a plain upsert from there
 * would be silently refused by RLS. `record_managed_webhook_subscription`
 * (migration 0082) is a SECURITY DEFINER function any authenticated session
 * can call, the same shape this app already uses for every other "an RLS
 * session needs one narrowly-scoped elevated write" case.
 */
export async function recordManagedWebhookSubscriptionOutcome(
  supabase: Client,
  outcome: { ok: true } | { ok: false; error: string },
): Promise<void> {
  const { error } = await supabase.rpc("record_managed_webhook_subscription", {
    p_ok: outcome.ok,
    p_error: outcome.ok ? null : outcome.error,
  });

  if (error && !isMissingColumnError(error) && !isMissingTableError(error) && !isMissingFunctionError(error)) {
    console.error("Failed to record WhatsApp managed webhook subscription outcome", error.message);
  }
}
