import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingFunctionError, isMissingTableError } from "@/core/db/missing-table";
import type { ReportCategoryId } from "./catalog";
import { ZERO_REPORT_BADGES, type ReportCategoryBadgeMap } from "./badge-types";

export type { ReportCategoryBadgeMap };
export { ZERO_REPORT_BADGES };

/**
 * Real "unseen activity" counts for the Financial Reports sidebar group —
 * one count per category, each counting rows in that category's own real
 * source table created since the signed-in owner last opened it (see
 * migration 0061's own comment for the exact table-per-category mapping).
 * Degrades to all-zero on a deployment that hasn't applied 0061 yet, same
 * "missing table/function never crashes the page" convention every other
 * post-launch RPC in this app follows.
 */
export async function getReportCategoryBadges(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<ReportCategoryBadgeMap> {
  const { data, error } = await supabase.rpc("report_category_badges", { p_org: organizationId });
  if (error) {
    if (isMissingFunctionError(error) || isMissingTableError(error)) return { ...ZERO_REPORT_BADGES };
    throw error;
  }

  const badges = { ...ZERO_REPORT_BADGES };
  for (const row of data ?? []) {
    if (row.category in badges) badges[row.category as ReportCategoryId] = row.unread_count ?? 0;
  }
  return badges;
}
