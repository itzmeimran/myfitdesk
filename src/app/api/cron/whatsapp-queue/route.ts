import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { drainWhatsAppQueue } from "@/features/whatsapp/queue";
import { recordQueueDrain } from "@/features/whatsapp/observability";

/**
 * Drains the WhatsApp send queue without discovering anything new — the
 * "worker/process endpoint" half of spec section 5, kept separate from
 * /api/cron/whatsapp-reminders (which also drains a bounded amount right
 * after enqueuing) so a backlog larger than one run's
 * WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN can be worked down without waiting for
 * tomorrow's daily discovery run.
 *
 * This project's two existing crons (reminders, recurring-expenses) both
 * run once daily in vercel.json, which is the safe assumption for a Vercel
 * Hobby-plan deployment (cron frequency there is capped at once/day). If
 * this deployment is on a plan that allows more frequent schedules, add an
 * entry here at whatever interval fits the expected send volume (e.g. every
 * 5-15 minutes) — this route is intentionally idempotent and safe to call
 * as often as wanted: an empty queue is a fast no-op, and concurrent calls
 * can never double-process the same row (see claimWhatsAppQueueBatch).
 * Until then, calling it by hand (same Bearer CRON_SECRET as every other
 * cron route) is the way to force a backlog through sooner.
 */

const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_MAX_BATCHES_PER_RUN = 25;

/** These routes walk a queue and call an external API per message, so the
 * default function timeout is the real bound on how much of a backlog one
 * invocation can clear. 300s is the Vercel maximum on paid plans and is
 * capped down automatically on plans that allow less, so it is safe to set
 * unconditionally. The queue is resumable either way: anything not reached
 * stays 'queued', and rows left mid-flight are recovered by
 * claim_whatsapp_queue_batch's stale-lock sweep (migration 0063).
 */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET) {
    return NextResponse.json({ error: "Cron isn't configured on this deployment." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();
  const summary = await drainWhatsAppQueue(supabase, {
    batchSize: serverEnv.WHATSAPP_QUEUE_BATCH_SIZE ?? DEFAULT_BATCH_SIZE,
    maxBatches: serverEnv.WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN ?? DEFAULT_MAX_BATCHES_PER_RUN,
  });
  await recordQueueDrain(supabase, summary);

  return NextResponse.json(summary);
}
