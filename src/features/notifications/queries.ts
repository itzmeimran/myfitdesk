import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

export type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];

/**
 * Recent activity feed rows for /dashboard/notifications — degrades to an
 * empty list if migration 0016 hasn't been applied yet (42P01), same
 * pattern as every other "new table, might not be live yet" fallback in
 * this app.
 *
 * `branchId`, when given, scopes the feed to that branch's own events plus
 * any org-wide ones (`branch_id is null` — e.g. an org with no branch yet
 * at insert time). Without this, a multi-branch org's notifications page
 * mixed every branch's events together even though the rest of that page
 * (and every other dashboard screen) is scoped to the current `?branch=`.
 */
export async function listNotifications(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId?: string | null,
  limit = 50,
): Promise<NotificationRow[]> {
  let query = supabase
    .from("notifications")
    .select("*")
    .eq("organization_id", organizationId);
  if (branchId) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`);
  }
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load notifications: ${error.message}`);
  }

  return data ?? [];
}

export async function countUnreadNotifications(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .is("read_at", null);

  if (error) {
    if (isMissingTableError(error)) return 0;
    throw new Error(`Failed to count notifications: ${error.message}`);
  }

  return count ?? 0;
}
