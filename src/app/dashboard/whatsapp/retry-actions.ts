"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createServiceClient } from "@/core/db/service-client";
import { checkRateLimit } from "@/core/rate-limit";
import { dispatchQueuedWhatsAppMessage, drainWhatsAppQueue, type DrainQueueSummary, type QueuedMessageRow } from "@/features/whatsapp/queue";

/**
 * "Retry now" for one stuck/failed WhatsApp message, from the Message
 * History detail sheet.
 *
 * Why this exists: a message can end up stuck showing "Sending"
 * indefinitely — status='processing' with nothing left to move it forward
 * — whenever the request that was dispatching it died mid-flight (a Meta/
 * network stall, the serverless function being killed) before it could
 * write back a final status. The only automatic recovery for that is
 * claim_whatsapp_queue_batch's stale-lock sweep (migration 0063), which
 * only runs when /api/cron/whatsapp-queue or /api/cron/whatsapp-reminders
 * actually fires — Vercel Cron runs once daily against Production, so a
 * preview/dev deployment (or a Production deployment between cron runs)
 * can leave a stuck message with no automatic path forward for hours.
 * This gives an owner a manual one.
 *
 * Lives outside `src/features/**` for the same reason
 * `dashboard/whatsapp/credit-actions.ts` does: whatsapp_messages has no
 * UPDATE policy for `authenticated` at all (see migration 0006 — only
 * select/insert), so dispatching a claimed row needs the service client,
 * and that absence of a policy is the actual security boundary, not an
 * implementation detail to route around.
 */

const retrySchema = z.string().uuid();

export type RetryWhatsAppMessageResult = { error: string | null };

export async function retryWhatsAppMessage(messageId: string): Promise<RetryWhatsAppMessageResult> {
  const parsed = retrySchema.safeParse(messageId);
  if (!parsed.success) return { error: "Invalid message." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can retry a WhatsApp message." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };

  if (!(await checkRateLimit(`whatsapp:retry:${ctx.organization.id}`, 20, 10 * 60 * 1000))) {
    return { error: "Too many retry attempts. Wait a few minutes and try again." };
  }

  const service = createServiceClient();
  const { data: row, error: loadError } = await service
    .from("whatsapp_messages")
    .select(
      "id, organization_id, member_id, payment_id, subscription_id, phone_number_e164, template_name, template_key, category, attempts, max_attempts, payload, status, locked_at, direction, origin, bulk_run_id, bulk_recipient_id, recipient_user_id, notification_type, scheduled_for, idempotency_key, deep_link, web_fallback_url",
    )
    .eq("id", parsed.data)
    .maybeSingle();

  if (loadError) return { error: `Couldn't load this message: ${loadError.message}` };
  // Scoped by hand, same as verifyWhatsAppCreditPayment above — the service
  // client bypasses RLS, so a cross-org id must be refused explicitly.
  if (!row || row.organization_id !== ctx.organization.id || row.direction !== "outbound") {
    return { error: "Message not found." };
  }
  if (row.status === "sent" || row.status === "delivered" || row.status === "read") {
    return { error: "This message has already been sent." };
  }
  if (row.status === "queued") {
    return { error: "This message is already queued and will be retried automatically." };
  }
  // Match the queue's 15-minute callback reconciliation lease.
  if (row.status === "processing" && row.locked_at && Date.now() - new Date(row.locked_at).getTime() < 15 * 60_000) {
    return { error: "This message is still sending — try again in a moment." };
  }

  // Claim it before dispatching, mirroring claim_whatsapp_queue_batch's own
  // "the UPDATE itself is the claim" pattern — a second concurrent click (two
  // tabs) that loses this race gets 0 rows back and does nothing, rather
  // than both dispatching and sending the member the message twice.
  let claim = service
    .from("whatsapp_messages")
    .update({
      status: "processing", locked_at: new Date().toISOString(),
      attempts: 0, next_attempt_at: null,
      meta_message_id: null, sent_at: null, failed_at: null,
      error_code: null, error_message: null,
    })
    .eq("id", row.id)
    .eq("organization_id", ctx.organization.id)
    .eq("status", row.status);
  // Compare the observed lease atomically: two clicks reading the same stale
  // 'processing' row cannot both replace its lease and send it.
  claim = row.locked_at ? claim.eq("locked_at", row.locked_at) : claim.is("locked_at", null);
  const { data: claimed } = await claim
    .select("id")
    .maybeSingle();
  if (!claimed) return { error: "This message is already being retried." };

  const queueRow: QueuedMessageRow = {
    ...row,
    id: row.id,
    organization_id: row.organization_id,
    member_id: row.member_id,
    payment_id: row.payment_id,
    phone_number_e164: row.phone_number_e164,
    template_name: row.template_name,
    template_key: row.template_key,
    category: row.category,
    attempts: 0,
    max_attempts: row.max_attempts,
    payload: row.payload as Record<string, unknown> | null,
  };
  const outcome = await dispatchQueuedWhatsAppMessage(service, queueRow);

  revalidatePath("/dashboard/whatsapp");

  if (outcome.outcome === "sent" || outcome.outcome === "retrying") return { error: null };
  if (outcome.outcome === "rate_limited") return { error: "WhatsApp is sending too fast right now. Try again in a minute." };
  return { error: outcome.error };
}

export type DrainWhatsAppQueueResult = { ok: true; summary: DrainQueueSummary } | { ok: false; error: string };

/**
 * Drains a bounded slice of the WhatsApp send queue right now, instead of
 * waiting for /api/cron/whatsapp-queue (Vercel Cron runs that once daily on
 * this deployment — see vercel.json). A bulk reminder or broadcast used to
 * only INSERT its whatsapp_messages rows and rely entirely on that daily
 * cron to ever dispatch them, which left the owning bulk_communication_runs
 * row sitting 'running' for up to 24 hours after every send — and while it
 * sat 'running', bulk_communication_runs_one_active (migration 0059)
 * refused every subsequent broadcast/reminder for that same org/branch/
 * category/channel with a raw duplicate-key error. Calling this right after
 * queuing (see SendBroadcastSection.tsx and SendBulkMessageSheet.tsx) sends
 * a normal-sized batch immediately and lets the run actually complete.
 *
 * Lives outside features/** for the same reason retryWhatsAppMessage does:
 * claim_whatsapp_queue_batch (migration 0063) is service_role-execute-only —
 * `authenticated` has no grant at all — so draining needs the service
 * client. Bounded to at most 200 messages (10 batches of 20) so this stays
 * inside an interactive request's own time budget; anything left over is
 * picked up by the next call here, or by the daily cron.
 */
export async function drainWhatsAppQueueNow(): Promise<DrainWhatsAppQueueResult> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only an owner can process the WhatsApp queue." };
  if (!(await checkRateLimit(`whatsapp:drain:${ctx.organization.id}`, 10, 60_000))) {
    return { ok: false, error: "Too many requests. Wait a moment and try again." };
  }

  const service = createServiceClient();
  try {
    const summary = await drainWhatsAppQueue(service, { batchSize: 20, maxBatches: 10 });
    revalidatePath("/dashboard/whatsapp");
    revalidatePath("/dashboard/communications");
    return { ok: true, summary };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't process the WhatsApp queue." };
  }
}
