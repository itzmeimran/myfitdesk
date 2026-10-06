import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingFunctionError } from "@/core/db/missing-table";
import { expandClaimedBroadcastCampaign } from "@/features/communications/campaign-scheduler";

/**
 * The ONE global scheduler for scheduled WhatsApp broadcast campaigns
 * (migration 0085). This is the platform-level cron job the architecture
 * revolves around: a gym owner's "send this at 7pm" is only ever a row in
 * bulk_communication_runs (status='scheduled', scheduled_at=<UTC instant>) —
 * never a cron job of their own. This route is the only thing that ever
 * looks for due rows, and it is triggered by Supabase's earliest-due timer
 * (see 0108's `process-whatsapp-scheduled-campaigns` job), not
 * by Vercel — Vercel Hobby cron cannot run more than once a day per entry,
 * which is the entire reason this moved to pg_cron + pg_net in the first
 * place.
 *
 * What this route does NOT do: send a single WhatsApp message. It claims due
 * campaigns (claim_due_broadcast_campaigns, an atomic status-guarded UPDATE —
 * see its own comment for why two overlapping ticks can never claim the same
 * campaign twice), expands each into real recipient + whatsapp_messages
 * rows, and stops. Actually sending is the durable queue worker's job
 * (drain-whatsapp-queue, /api/cron/whatsapp-queue) — same separation of
 * concerns the reminder cron already established between "discover" and
 * "drain".
 */

const DEFAULT_LIMIT = 20;

// Discovering and expanding a campaign means real Graph API calls (template
// lookup) and inserting up to hundreds of rows — bounded by Vercel's own
// function timeout, same reasoning as the queue-drain route.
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

  const { data: claimed, error: claimError } = await supabase.rpc("claim_due_broadcast_campaigns", {
    p_limit: DEFAULT_LIMIT,
  });
  if (claimError) {
    if (isMissingFunctionError(claimError)) {
      return NextResponse.json({ error: "Migration 0085 (claim_due_broadcast_campaigns) isn't applied yet." }, { status: 503 });
    }
    console.error("Couldn't claim due WhatsApp broadcast campaigns", claimError.message);
    return NextResponse.json({ error: claimError.message }, { status: 500 });
  }

  const summary = { claimed: claimed?.length ?? 0, queued: 0, failed: 0, retried: 0 };

  for (const run of claimed ?? []) {
    const outcome = await expandClaimedBroadcastCampaign(supabase, run);

    if (outcome.outcome === "queued") {
      summary.queued += 1;
      console.log("Scheduled WhatsApp campaign expanded", {
        campaignId: run.id,
        organizationId: run.organization_id,
        groupId: run.group_id,
        total: outcome.total,
        skipped: outcome.skipped,
      });
    } else if (outcome.outcome === "retry") {
      summary.retried += 1;
      const { error: releaseError } = await supabase.rpc("release_broadcast_campaign_claim", {
        p_run_id: run.id,
        ...(outcome.waitingForAudience ? { p_retry_at: new Date(Date.now() + 5 * 60_000).toISOString() } : {}),
      });
      if (releaseError && !isMissingFunctionError(releaseError)) {
        console.error("Couldn't release a WhatsApp campaign claim for retry", { campaignId: run.id, error: releaseError.message });
      }
      console.warn("Scheduled WhatsApp campaign will retry next tick", { campaignId: run.id, reason: outcome.error });
    } else {
      summary.failed += 1;
      const { error: failError } = await supabase
        .from("bulk_communication_runs")
        .update({ status: "failed", error_message: outcome.error, completed_at: new Date().toISOString() })
        .eq("id", run.id)
        .eq("status", "queuing");
      if (failError) {
        console.error("Couldn't record a scheduled WhatsApp campaign as failed", { campaignId: run.id, error: failError.message });
      }
      console.error("Scheduled WhatsApp campaign failed to expand", { campaignId: run.id, reason: outcome.error });
    }
  }

  if (summary.claimed > 0) console.info("[WhatsApp Campaign Worker]", {
    jobsFound: summary.claimed, jobsProcessed: summary.queued,
    failed: summary.failed, retrying: summary.retried,
    executionTimeMs: Math.round(performance.now() - started),
  });
  return NextResponse.json(summary);
}

export const GET = withApiMonitoring(handleGET);
