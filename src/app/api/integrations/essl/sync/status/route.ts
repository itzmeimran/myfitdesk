import { NextResponse } from "next/server";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getSmartAccessState, listRecentSyncJobs } from "@/features/smart-access/queries";
import { liveSyncSupported } from "@/features/smart-access/sync-service";

/** Connection and recent-job status for the caller's own gym (owner only,
 * entitled gyms only). */
async function handleGET() {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  if (!state.entitled) return NextResponse.json({ status: "unavailable", reason: "not_entitled" }, { status: 403 });
  const jobs = await listRecentSyncJobs(supabase, ctx.organization.id);
  return NextResponse.json({
    status: state.active ? "active" : "inactive",
    integration: state.integration
      ? {
          configurationStatus: state.integration.configurationStatus,
          enabled: state.integration.isEnabled,
          lastEventReceivedAt: state.integration.lastEventReceivedAt,
          dataCompleteUntil: state.integration.lastSuccessfulSyncAt,
          lastError: state.integration.lastSyncError,
        }
      : null,
    liveDeviceSync: liveSyncSupported("essl"),
    jobs: jobs.map((j) => ({
      id: j.id,
      type: j.sync_type,
      status: j.status,
      total: j.total_records,
      succeeded: j.successful_records,
      failed: j.failed_records,
      createdAt: j.created_at,
      completedAt: j.completed_at,
      error: j.error_summary,
    })),
  });
}

export const GET = withApiMonitoring(handleGET);
