import "server-only";
import { createClient } from "@/core/db/server-client";
import type { SessionContext } from "@/core/auth/get-session-context";
import { todayIsoInTimeZone } from "@/core/membership/status";

export function listScope(ctx: SessionContext) {
  const branch = ctx.currentBranch;
  if (!branch) throw new Error("No current branch.");
  return JSON.stringify([ctx.userId, ctx.organization.id, ctx.role, branch.id, ctx.billing.canWrite,
    ctx.preferences.membersPageSize, branch.currency, branch.timezone, todayIsoInTimeZone(branch.timezone)]);
}

export async function listRevision(branch: string, view: "members" | "expiry") {
  const { data, error } = await (await createClient()).from("dashboard_list_revisions")
    .select("members,expiry").eq("branch_id", branch).maybeSingle();
  if (error) throw new Error("Couldn’t check the list revision.");
  return data?.[view] ?? 0;
}
