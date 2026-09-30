import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { discoverOwnerNotifications } from "@/features/owner-notifications/discovery";
import { recordOwnerNotificationScan } from "@/features/whatsapp/observability";

/**
 * Central discovery pass for every gym-owner automation. It only creates
 * idempotent queue rows; the existing per-minute WhatsApp worker performs
 * data generation, Meta calls and retries with controlled batching.
 */
export const maxDuration = 60;

async function handleGET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET) {
    return NextResponse.json({ error: "Cron isn't configured on this deployment." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();
  try {
    const summary = await discoverOwnerNotifications(supabase);
    await recordOwnerNotificationScan(supabase, summary.queued, Object.values(summary.skipped).reduce((a, b) => a + (b ?? 0), 0));
    return NextResponse.json(summary);
  } catch (error) {
    console.error("[owner-whatsapp] discovery failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Owner notification discovery failed." }, { status: 500 });
  }
}

export const GET = withApiMonitoring(handleGET);
