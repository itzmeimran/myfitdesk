import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { recordOwnerNotificationScan } from "@/features/whatsapp/observability";
import { isMissingFunctionError } from "@/core/db/missing-table";

/**
 * Claims only organizations due for a daily pass or a credit balance event.
 * It only creates idempotent queue rows; the event-driven queue worker performs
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
  const started = performance.now();
  // Loaded on first use: most invocations find nothing due and return after
  // one RPC, so they shouldn't pay to load the discovery module graph.
  const discover = async (...args: Parameters<typeof import("@/features/owner-notifications/discovery").discoverOwnerNotifications>) =>
    (await import("@/features/owner-notifications/discovery")).discoverOwnerNotifications(...args);
  try {
    // Explicit operator rollback path; still protected by the cron bearer.
    if (request.nextUrl.searchParams.get("full_scan") === "1") {
      const summary = await discover(supabase);
      if (summary.queued > 0) await recordOwnerNotificationScan(supabase, summary.queued, 0);
      return NextResponse.json(summary);
    }
    const { data: claims, error } = await supabase.rpc("claim_due_owner_whatsapp_organizations", { p_limit: 100 });
    if (error) {
      // Deploy code first. The old minute cron remains functional until 0108
      // is applied; never silently ignore other database failures.
      if (!isMissingFunctionError(error)) throw new Error(error.message);
      const summary = await discover(supabase);
      if (summary.queued > 0) await recordOwnerNotificationScan(supabase, summary.queued, 0);
      return NextResponse.json(summary);
    }
    const summary = { organizations: claims?.length ?? 0, queued: 0, failed: 0 };
    if (summary.organizations === 0) return NextResponse.json(summary);
    // Two batched discovery passes, not six queries per organization.
    for (const dailyDue of [true, false]) {
      const group = (claims ?? []).filter((claim) => claim.daily_due === dailyDue);
      if (group.length === 0) continue;
      let success = false;
      try {
        const result = await discover(supabase, {
          organizationIds: group.map((claim) => claim.organization_id),
          ...(dailyDue ? {} : { onlyType: "whatsapp_credits_low" as const }),
        });
        summary.queued += result.queued;
        success = true;
      } finally {
        const { error: finishError } = await supabase.rpc("finish_owner_whatsapp_organizations", {
          p_claims: group.map(({ organization_id, claim_token }) => ({ organization_id, claim_token })),
          p_success: success,
        });
        if (finishError) throw new Error(finishError.message);
      }
    }
    if (summary.organizations > 0) {
      await recordOwnerNotificationScan(supabase, summary.queued, 0);
      console.info("[WhatsApp Owner Discovery]", {
        jobsFound: summary.organizations, jobsProcessed: summary.organizations,
        failed: summary.failed, queued: summary.queued,
        executionTimeMs: Math.round(performance.now() - started),
      });
    }
    return NextResponse.json(summary);
  } catch (error) {
    console.error("[owner-whatsapp] discovery failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Owner notification discovery failed." }, { status: 500 });
  }
}

export const GET = withApiMonitoring(handleGET);
