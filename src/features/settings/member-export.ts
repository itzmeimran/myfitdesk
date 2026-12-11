import { recordGymDownload } from "@/core/auth/gym-downloads";
import "server-only";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listMembers } from "@/features/members/queries";
import { memberCsv } from "./member-csv";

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

  await recordGymDownload(ctx.organization.id, "members");

  return {
    csv: memberCsv(members),
    filename: `${ctx.currentBranch.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-members.csv`,
  };
}
