import { withApiMonitoring } from "@/core/perf/api-monitor";
import { NextRequest } from "next/server";
import { GET as buildReportsCsvResponse } from "@/app/dashboard/reports/export/route";
import { withMobileAuth } from "@/core/http/mobile-api";

/** Bearer-authenticated facade over the canonical Financial Reports CSV
 * builder. Keeping one builder guarantees web and Android export parity. */
async function handleGET(request: NextRequest) {
  return withMobileAuth(request, async () => buildReportsCsvResponse(request));
}

export const GET = withApiMonitoring(handleGET);
