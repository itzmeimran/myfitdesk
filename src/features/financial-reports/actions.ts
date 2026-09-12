"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { isMissingTableError } from "@/core/db/missing-table";
import type { ReportCategoryId } from "./catalog";

/**
 * Marks a Financial Reports category "seen" by the signed-in owner, right
 * now — clears that category's sidebar badge for this account only.
 * `report_category_views` (migration 0061) is per (user, organization,
 * category), so a co-owner's own badge is untouched — see the migration's
 * own comment for why that isolation matters here specifically.
 *
 * Called from `ReportCategoryViewTracker`'s `useEffect` on mount/category
 * change, never during the report page's own server render: Next prefetches
 * a hovered or in-viewport `<Link>`'s RSC payload ahead of an actual click
 * (see this app's own "Navigation loading states" notes on prefetching), so
 * marking a category viewed as a side effect of rendering it would clear a
 * badge nobody actually looked at yet. `useEffect` only runs once a page
 * has genuinely mounted, not on a prefetch.
 */
export async function markReportCategoryViewed(category: ReportCategoryId): Promise<void> {
  const ctx = await getSessionContext();
  // Financial Reports is owner-only (nav-items.ts, and loadFinancialReport's
  // own ReportAccessError) — a non-owner reaching this somehow has nothing
  // to mark, since they never see this badge in the first place.
  if (ctx.role !== "owner") return;

  const supabase = await createClient();
  const { error } = await supabase.from("report_category_views").upsert(
    {
      user_id: ctx.userId,
      organization_id: ctx.organization.id,
      category,
      last_viewed_at: new Date().toISOString(),
    },
    { onConflict: "user_id,organization_id,category" },
  );

  if (error && !isMissingTableError(error)) {
    throw new Error(`Couldn't mark this report category viewed: ${error.message}`);
  }
}
