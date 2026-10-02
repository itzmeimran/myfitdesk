import { NextResponse } from "next/server";
import { serverEnv } from "@/core/config/server";
import { createServiceClient } from "@/core/db/service-client";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import { reconcileAutoPayPrices } from "@/features/billing/repricing";
export const maxDuration = 300;
async function handleGET(request: Request) {
  if (!serverEnv.CRON_SECRET) return NextResponse.json({ error: "Cron isn't configured." }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!serverEnv.PLATFORM_AUTOPAY_ENABLED) return NextResponse.json({ skipped: "autopay_disabled" });
  try {
    const result = await reconcileAutoPayPrices(createServiceClient());
    return NextResponse.json(result, { status: result.failed ? 503 : 200 });
  } catch { return NextResponse.json({ error: "AutoPay price reconciliation failed." }, { status: 503 }); }
}
export const GET = withApiMonitoring(handleGET);
