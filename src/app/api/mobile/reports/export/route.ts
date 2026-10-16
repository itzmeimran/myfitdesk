import { withApiMonitoring } from "@/core/perf/api-monitor";
import { NextRequest } from "next/server";
import { GET as buildReportsExportResponse } from "@/app/dashboard/reports/export/route";
import { mobileError, responseForThrown, withMobileAuth } from "@/core/http/mobile-api";

/** Bearer-authenticated facade over the canonical Financial Reports CSV/PDF
 * builder. Keeping one builder guarantees web and Android export parity.
 *
 * The web builder answers refusals as plain text and lets session gates
 * `redirect()`; a phone can't follow either (a redirect lands on an HTML
 * login page the app reads as a broken file), so both become the mobile
 * API's JSON error shape here. */
async function handleGET(request: NextRequest) {
  return withMobileAuth(request, async () => {
    let response: Response;
    try {
      response = await buildReportsExportResponse(request);
    } catch (error) {
      return responseForThrown(error, "reports.export");
    }
    if (response.ok) return response;
    const message = (await response.text().catch(() => "")).trim();
    if (response.status === 403) {
      return mobileError(403, "failed", message || "Financial reports are visible to the gym owner only.");
    }
    return mobileError(response.status >= 500 ? 500 : 400, response.status >= 500 ? "server_error" : "bad_request",
      message || "Couldn't export this report. Try again.");
  });
}

export const GET = withApiMonitoring(handleGET);
