"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listAuditLogEntries, type AuditLogPage } from "@/features/audit-log/queries";

/** "Load more" for the audit trail — an imperative Server Action, same
 * pattern as AddMemberWizard/NotificationsBell, since AuditLogList calls it
 * directly from a Client Component rather than binding it to a form. */
export async function loadMoreAuditLog(cursor: number): Promise<AuditLogPage | { error: string }> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can see the activity trail." };
  }

  const supabase = await createClient();
  try {
    return await listAuditLogEntries(supabase, ctx.organization.id, cursor);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Couldn't load more activity." };
  }
}
