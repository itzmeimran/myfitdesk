import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { NotificationRow } from "@/features/notifications/queries";
import { visibleNotifications, type NotificationViewer } from "@/features/notifications/visibility";
import { resolveNotificationLinks } from "@/features/notifications/targets";
import { activitySources, mergeRelatedActivity } from "@/features/notifications/grouping";
import { loadActivityDetails, presentActivity } from "@/features/notifications/activity-presentation";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { zonedDayIso } from "@/core/dates/timezone";

export type OverviewActivityItem = {
  id: string;
  ids: string[];
  type: string;
  title: string;
  subtitle: string | null;
  secondaryLabel: string | null;
  createdAt: string;
  unread: boolean;
  href: string | null;
};

/** Today's bounded dashboard slice, using the history feed's visibility,
 * grouping, presentation and destinations. Raw history is never rewritten. */
export async function buildOverviewActivity(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  viewer: NotificationViewer,
  branchId: string | null,
  rows: NotificationRow[],
  limit: number,
  timeZone: string,
): Promise<OverviewActivityItem[]> {
  const todayIso = todayIsoInTimeZone(timeZone);
  const today = rows.filter((row) => zonedDayIso(row.created_at, timeZone) === todayIso);
  const visible = visibleNotifications(today, viewer);
  const branchSuffix = branchId ? `?branch=${branchId}` : "";
  const { hrefByNotificationId, paymentSubscriptionId, memberBySubscriptionId } = await resolveNotificationLinks(
    supabase, organizationId, visible, branchSuffix,
  );
  const merged = mergeRelatedActivity(visible, paymentSubscriptionId, memberBySubscriptionId).slice(0, limit);
  const details = await loadActivityDetails(supabase, organizationId, merged, paymentSubscriptionId);
  return merged.map((entry) => {
    const row = entry.kind === "single" ? entry.row : entry.primary;
    const target = entry.kind === "merged" ? entry.secondary : row;
    const sources = activitySources(entry);
    const presentation = presentActivity(entry, details);
    return {
      id: target.id,
      ids: sources.map((source) => source.id),
      type: row.type,
      title: presentation.title,
      subtitle: presentation.subtitle,
      secondaryLabel: presentation.metadata,
      createdAt: presentation.createdAt,
      unread: sources.some((source) => !source.readAt),
      href: hrefByNotificationId.get(target.id)?.href ?? hrefByNotificationId.get(row.id)?.href ?? null,
    };
  });
}
