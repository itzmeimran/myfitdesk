import type { NextRequest } from "next/server";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listMembers } from "@/features/members/queries";

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest) {
  const branchParam = request.nextUrl.searchParams.get("branch") ?? undefined;
  const ctx = await getSessionContext(branchParam);

  if (!ctx.currentBranch) {
    return new Response("No branch to export members for.", { status: 400 });
  }

  const supabase = await createClient();
  const members = await listMembers(supabase, ctx.organization.id, ctx.currentBranch.id);

  const header = ["Member ID", "Name", "Gender", "Phone", "Email", "Status", "Joined"]
    .map(csvCell)
    .join(",");
  const rows = members.map((m) =>
    [
      m.member_code,
      `${m.first_name} ${m.last_name ?? ""}`.trim(),
      m.gender ?? "",
      m.phone_e164 ?? "",
      m.email ?? "",
      m.status,
      m.joined_on,
    ]
      .map(csvCell)
      .join(","),
  );
  const csv = [header, ...rows].join("\n") + "\n";

  const filename = `${ctx.currentBranch.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-members.csv`;

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
