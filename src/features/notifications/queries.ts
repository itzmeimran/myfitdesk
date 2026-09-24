import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

type NotificationTable = Database["public"]["Tables"]["notifications"]["Row"];

/** A notification plus whether *this* viewer has read it. `readAt` is that
 * viewer's own read mark, never anyone else's — see migration 0024. */
export type NotificationRow = NotificationTable & { readAt: string | null };

/** Cursors a "load older" fetch strictly after the last row's own
 * (created_at, id) — id breaks ties for two rows written in the same
 * request-local instant (Postgres's `now()` is constant per statement, and
 * several `createNotification` calls can land within the same millisecond
 * of wall-clock time), which a `created_at`-only cursor could otherwise
 * skip or repeat across a page boundary. */
export type NotificationCursor = { createdAt: string; id: string };

/**
 * Recent activity for /dashboard/notifications, annotated with the calling
 * user's own read state.
 *
 * The read marks live in `notification_reads` keyed by (notification,
 * user), so this embeds that table filtered to the caller. PostgREST
 * returns the embed as an array — empty when this user hasn't read the
 * row — which is exactly the "absence means unread" rule the schema uses.
 *
 * `branchId`, when given, scopes the feed to that branch's own events plus
 * any org-wide ones (`branch_id is null` — e.g. an org with no branch yet
 * at insert time). Without this, a multi-branch org's notifications page
 * mixed every branch's events together even though the rest of that page
 * (and every other dashboard screen) is scoped to the current `?branch=`.
 *
 * `cursor`, when given, fetches the page strictly older than it — see
 * `NotificationCursor`. Omitted for every existing caller (Overview's
 * five-row "Recent activity" widget, and this page's own first load), so
 * this stays additive rather than a breaking signature change.
 *
 * Degrades to an unannotated list if migration 0024 hasn't been applied
 * yet, and to an empty list if 0016 hasn't — same "new table might not be
 * live yet" pattern as everywhere else in this app.
 */
export async function listNotifications(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  userId: string,
  branchId?: string | null,
  limit = 50,
  cursor?: NotificationCursor | null,
): Promise<NotificationRow[]> {
  let query = supabase
    .from("notifications")
    .select("*, notification_reads!left(read_at, user_id)")
    .eq("organization_id", organizationId)
    .eq("notification_reads.user_id", userId);
  if (branchId) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`);
  }
  if (cursor) {
    query = query.or(
      `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
    );
  }
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingTableError(error)) return [];
    // 0016 applied but 0024 not yet — fall back to the plain list rather
    // than showing nothing, treating everything as unread.
    if (error.code === "42P01" || error.code === "PGRST200") {
      let plainQuery = supabase
        .from("notifications")
        .select("*")
        .eq("organization_id", organizationId);
      if (branchId) {
        plainQuery = plainQuery.or(`branch_id.eq.${branchId},branch_id.is.null`);
      }
      if (cursor) {
        plainQuery = plainQuery.or(
          `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
        );
      }
      const plain = await plainQuery
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);
      if (plain.error) {
        if (isMissingTableError(plain.error)) return [];
        throw new Error(`Failed to load notifications: ${plain.error.message}`);
      }
      return (plain.data ?? []).map((n) => ({ ...n, readAt: null }));
    }
    throw new Error(`Failed to load notifications: ${error.message}`);
  }

  return (data ?? []).map((row) => {
    const { notification_reads: reads, ...n } = row as NotificationTable & {
      notification_reads: { read_at: string; user_id: string }[] | null;
    };
    return { ...n, readAt: reads?.[0]?.read_at ?? null };
  });
}

/**
 * How many notifications this user personally hasn't read yet.
 *
 * Goes through the `unread_notification_count` SQL function so it stays one
 * round trip — counting "rows with no matching read mark" isn't something
 * PostgREST can express directly.
 */
export async function countUnreadNotifications(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<number> {
  const { data, error } = await supabase.rpc("unread_notification_count", { p_org: organizationId });

  if (error) {
    // Function missing (0024 not applied) — fall back to the per-user
    // count computed in the app so the badge still works.
    if (isMissingTableError(error) || error.code === "42883" || error.code === "PGRST202") {
      return countUnreadFallback(supabase, organizationId);
    }
    throw new Error(`Failed to count notifications: ${error.message}`);
  }

  return data ?? 0;
}

async function countUnreadFallback(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .is("read_at", null);
  if (error) return 0;
  return count ?? 0;
}
