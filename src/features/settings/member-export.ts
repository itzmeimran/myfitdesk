import "server-only";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listMembers } from "@/features/members/queries";

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export type MemberCsvExport = {
  csv: string;
  filename: string;
};

/**
 * Builds the Settings member export under the caller's authenticated
 * session. Browser and mobile routes both use this function so branch
 * resolution, RLS, columns, ordering, and CSV escaping cannot drift.
 */
export async function buildMemberCsvExport(
  requestedBranchId?: string,
): Promise<MemberCsvExport | null> {
  const ctx = await getSessionContext(requestedBranchId);

  if (!ctx.currentBranch) return null;

  const supabase = await createClient();
  const members = await listMembers(
    supabase,
    ctx.organization.id,
    ctx.currentBranch.id,
  );

  const header = ["Member ID", "Name", "Gender", "Phone", "Email", "Status", "Joined"]
    .map(csvCell)
    .join(",");
  const rows = members.map((member) =>
    [
      member.member_code,
      `${member.first_name} ${member.last_name ?? ""}`.trim(),
      member.gender ?? "",
      member.phone_e164 ?? "",
      member.email ?? "",
      member.status,
      member.joined_on,
    ]
      .map(csvCell)
      .join(","),
  );

  return {
    csv: [header, ...rows].join("\n") + "\n",
    filename: `${ctx.currentBranch.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-members.csv`,
  };
}
