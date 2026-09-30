import { withApiMonitoring } from "@/core/perf/api-monitor";
import type { NextRequest } from "next/server";
import { buildMemberCsvExport } from "@/features/settings/member-export";

async function handleGET(request: NextRequest) {
  const branchParam = request.nextUrl.searchParams.get("branch") ?? undefined;
  const memberExport = await buildMemberCsvExport(branchParam);

  if (!memberExport) {
    return new Response("No branch to export members for.", { status: 400 });
  }

  return new Response(memberExport.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${memberExport.filename}"`,
    },
  });
}

export const GET = withApiMonitoring(handleGET);
