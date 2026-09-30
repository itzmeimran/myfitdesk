import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingFunctionError, isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";

/**
 * Promotes every gym whose scheduled package (migration 0074) is due to
 * start — its current period has actually ended and something was queued
 * for exactly that moment via admin_myfitdesk's "Change package" action
 * (its migration 1013). Same shape as every other "derive from dates,
 * materialize on a schedule" cron in this app (/api/cron/reminders,
 * /api/cron/whatsapp-reminders, /api/cron/recurring-expenses): a shared
 * CRON_SECRET bearer check, the service client (organization_subscriptions
 * has no write policy for any client role — see 0028/0074's own comments),
 * one call to the bulk, single-statement SQL function that does the
 * actual promotion.
 *
 * Idempotent by construction, not by a dedupe table: once a row is
 * promoted its pending_* columns are cleared, so re-running this on a
 * missed day (or twice in one day) touches only rows that are still
 * actually due — never re-applies an already-activated package.
 */
async function handleGET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET) {
    return NextResponse.json({ error: "Cron isn't configured on this deployment." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();

  const { data, error } = await supabase.rpc("activate_due_pending_subscription_packages");

  if (error) {
    if (isMissingFunctionError(error) || isMissingColumnError(error) || isMissingTableError(error)) {
      return NextResponse.json({
        skipped: "Migration 0074 (scheduled subscription packages) isn't applied on this deployment yet.",
      });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ activated: data ?? 0 });
}

export const GET = withApiMonitoring(handleGET);
