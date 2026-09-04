"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getBranchStrip, type BranchStripItem } from "@/features/dashboard/queries";

/**
 * Active/expiring counts per branch, for the branch-switch sheet.
 *
 * Deliberately a Server Action called when the sheet *opens*, not a prop
 * computed in `dashboard/layout.tsx`. Computing it in the layout meant
 * every dashboard navigation paid for a scan of every branch's
 * subscription rows purely to populate a sheet most navigations never
 * open. The sheet is the only consumer, so it fetches its own data.
 */
export async function getBranchSwitchStats(): Promise<BranchStripItem[]> {
  const ctx = await getSessionContext();
  const supabase = await createClient();
  return getBranchStrip(supabase, ctx.organization.id, ctx.branches);
}
