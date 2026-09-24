"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { buildActivityPage, type ActivityPage } from "@/features/notifications/build-activity-page";
import type { NotificationCursor } from "@/features/notifications/queries";

export type LoadMoreNotificationsResult = ActivityPage | { error: string };

/**
 * The Notifications page's "Load more" — called imperatively from
 * `NotificationsFeed`, same pattern as `loadMoreAuditLog`. Re-derives the
 * branch scope and viewer role from the session rather than trusting
 * anything the client passes beyond the cursor, exactly like every other
 * paginated/filtered query in this app.
 */
export async function loadMoreNotifications(
  cursor: NotificationCursor,
  branchId: string | null,
): Promise<LoadMoreNotificationsResult> {
  try {
    const ctx = await getSessionContext(branchId ?? undefined);
    const supabase = await createClient();
    const timeZone = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;

    return await buildActivityPage(
      supabase,
      ctx.organization.id,
      { role: ctx.role, userId: ctx.userId },
      ctx.currentBranch?.id ?? null,
      timeZone,
      cursor,
    );
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't load more activity." };
  }
}
