import { withApiMonitoring } from "@/core/perf/api-monitor";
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
 * the next daily reminder-discovery run.
 *
 * Committed queue changes and due-time wakes invoke this worker (0108). The
 * route is intentionally idempotent: an empty queue is a fast no-op, and
 * concurrent calls cannot double-process the same row (see
 * claimWhatsAppQueueBatch).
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

async function handleGET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET) {
    return NextResponse.json({ error: "Cron isn't configured on this deployment." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();
  const started = performance.now();
  const summary = await drainWhatsAppQueue(supabase, {
    batchSize: serverEnv.WHATSAPP_QUEUE_BATCH_SIZE ?? DEFAULT_BATCH_SIZE,
    maxBatches: serverEnv.WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN ?? DEFAULT_MAX_BATCHES_PER_RUN,
    maxDurationMs: 240_000,
  });
  await recordQueueDrain(supabase, summary);
  if (summary.batches > 0) console.info("[WhatsApp Worker]", {
    jobsFound: summary.claimed,
    jobsProcessed: summary.sent + summary.failed + summary.retrying + summary.skipped,
    failed: summary.failed,
    retrying: summary.retrying,
    rateLimited: summary.rateLimited,
    executionTimeMs: Math.round(performance.now() - started),
  });

  return NextResponse.json(summary);
}

export const GET = withApiMonitoring(handleGET);
