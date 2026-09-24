"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createServiceClient } from "@/core/db/service-client";
import { checkRateLimit } from "@/core/rate-limit";
import { dispatchQueuedWhatsAppMessage, type QueuedMessageRow } from "@/features/whatsapp/queue";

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

  if (!(await checkRateLimit(`whatsapp:retry:${ctx.organization.id}`, 20, 10 * 60 * 1000))) {
    return { error: "Too many retry attempts. Wait a few minutes and try again." };
  }

  const service = createServiceClient();
  const { data: row, error: loadError } = await service
    .from("whatsapp_messages")
    .select(
      "id, organization_id, member_id, payment_id, phone_number_e164, template_name, template_key, category, attempts, max_attempts, payload, status, locked_at, direction",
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
  // A row genuinely mid-flight (locked in the last minute) is left alone —
  // retrying it here too would risk two concurrent dispatches sending the
  // same member the same message twice. Anything older than that is either
  // truly stuck (locked_at set, request died) or was never locked at all
  // (the bug this action exists to route around for existing rows).
  if (row.status === "processing" && row.locked_at && Date.now() - new Date(row.locked_at).getTime() < 60_000) {
    return { error: "This message is still sending — try again in a moment." };
  }

  // Claim it before dispatching, mirroring claim_whatsapp_queue_batch's own
  // "the UPDATE itself is the claim" pattern — a second concurrent click (two
  // tabs) that loses this race gets 0 rows back and does nothing, rather
  // than both dispatching and sending the member the message twice.
  const { data: claimed } = await service
    .from("whatsapp_messages")
    .update({ status: "processing", locked_at: new Date().toISOString() })
    .eq("id", row.id)
    .in("status", ["processing", "failed", "skipped"])
    .select("id")
    .maybeSingle();
  if (!claimed) return { error: "This message is already being retried." };

  const queueRow: QueuedMessageRow = {
    id: row.id,
    organization_id: row.organization_id,
    member_id: row.member_id,
    payment_id: row.payment_id,
    phone_number_e164: row.phone_number_e164,
    template_name: row.template_name,
    template_key: row.template_key,
    category: row.category,
    attempts: row.attempts,
    max_attempts: row.max_attempts,
    payload: row.payload as Record<string, unknown> | null,
  };
  const outcome = await dispatchQueuedWhatsAppMessage(service, queueRow);

  revalidatePath("/dashboard/whatsapp");

  if (outcome.outcome === "sent" || outcome.outcome === "retrying") return { error: null };
  if (outcome.outcome === "rate_limited") return { error: "WhatsApp is sending too fast right now. Try again in a minute." };
  return { error: outcome.error };
}
