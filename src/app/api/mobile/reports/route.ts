import { withApiMonitoring } from "@/core/perf/api-monitor";
import { mobileError, mobileJson, responseForThrown, withMobileAuth } from "@/core/http/mobile-api";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { createClient } from "@/core/db/server-client";
import { findCategory, resolveReport, type ReportId } from "@/features/financial-reports/catalog";
import { getReportView } from "@/features/financial-reports/service";
import { loadFinancialReport, ReportAccessError } from "@/features/reports/service";

const REVENUE_REPORTS = new Set<ReportId>([
  "revenue-report",
  "payment-collections",
  "payment-methods",
  "outstanding-dues",
  "refunds-adjustments",
]);

/** Bearer-only report read endpoint. It returns only server-computed values;
 * the native client never reimplements report aggregation or period rules. */
async function handleGET(request: Request) {
  return withMobileAuth(request, async () => {
    const sp = new URL(request.url).searchParams;
    const category = findCategory("revenue");
    const selected = resolveReport(category, sp.get("report"));
    if (!REVENUE_REPORTS.has(selected.id)) {
      return mobileError(400, "bad_request", "This report isn't available in the app yet.");
    }
    const page = Math.max(1, Number(sp.get("page")) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(sp.get("pageSize")) || 25));

    try {
      const loaded = await loadFinancialReport({
        branch: sp.get("branch") ?? undefined,
        period: sp.get("period") ?? undefined,
        start: sp.get("start") ?? undefined,
        end: sp.get("end") ?? undefined,
        scope: sp.get("scope") ?? undefined,
      });
      const { ctx, report, applied } = loaded;
      const view = selected.id === "revenue-report"
        ? null
        : await getReportView(await createClient(), {
            reportId: selected.id,
            organizationId: ctx.organization.id,
            branchId: ctx.currentBranch?.id ?? null,
            branchName: ctx.currentBranch?.name ?? "",
            branches: ctx.branches.filter((branch) => branch.status === "active").map((branch) => ({ id: branch.id, name: branch.name, timezone: branch.timezone })),
            gymId: ctx.currentBranch?.gym_id ?? ctx.branches[0]?.gym_id ?? null,
            timeZone: report.timeZone,
            currency: report.currency,
            period: report.period,
            todayIso: todayIsoInTimeZone(report.timeZone),
            report,
            page,
            pageSize,
          });

      return mobileJson({
        result: {
          reportId: selected.id,
          reportName: selected.name,
          applied,
          branches: ctx.branches.map((branch) => ({ id: branch.id, name: branch.name, status: branch.status })),
          report,
          view,
        },
      });
    } catch (error) {
      if (error instanceof ReportAccessError) return mobileError(403, "failed", error.message);
      return responseForThrown(error, "reports.read");
    }
  });
}

export const GET = withApiMonitoring(handleGET);
