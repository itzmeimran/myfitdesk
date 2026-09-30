import { withApiMonitoring } from "@/core/perf/api-monitor";
import { mobileError, responseForThrown, withMobileAuth } from "@/core/http/mobile-api";
import { buildMemberCsvExport } from "@/features/settings/member-export";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/mobile/exports/members?branch=<id>
 *
 * Returns the same Settings CSV as the browser route, but authenticates only
 * with the Android app's Supabase bearer token. Cookies are never consulted.
 */
async function handleGET(request: Request) {
  return withMobileAuth(request, async () => {
    try {
      const branchId = new URL(request.url).searchParams.get("branch") ?? undefined;
      const memberExport = await buildMemberCsvExport(branchId);

      if (!memberExport) {
        return mobileError(400, "bad_request", "No branch to export members for.");
      }

      return new Response(memberExport.csv, {
        headers: {
          ...NO_STORE,
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${memberExport.filename}"`,
        },
      });
    } catch (error) {
      return responseForThrown(error, "members.exportCsv");
    }
  });
}

export const GET = withApiMonitoring(handleGET);
