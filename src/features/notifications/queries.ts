import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

export type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];

/** Recent activity feed rows for /dashboard/notifications — degrades to an
 * empty list if migration 0016 hasn't been applied yet (42P01), same
 * pattern as every other "new table, might not be live yet" fallback in
 * this app. */
export async function listNotifications(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  limit = 50,
): Promise<NotificationRow[]> {
  const { data, error } = await supabase
    .from("notifications")
    .select("*")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(limit);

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
