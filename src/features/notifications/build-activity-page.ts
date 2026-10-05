import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { listNotifications, type NotificationCursor } from "@/features/notifications/queries";
import { visibleNotifications, type NotificationViewer } from "@/features/notifications/visibility";
import { resolveNotificationLinks } from "@/features/notifications/targets";
import { activitySources, mergeRelatedActivity } from "@/features/notifications/grouping";
import { categoryFor, type NotificationCategory } from "@/features/notifications/categories";
import { loadActivityDetails, presentActivity } from "@/features/notifications/activity-presentation";

/** One page's worth of already-fetched, filtered, linked and grouped
 * activity, ready for the client feed to render — nothing left for the
 * browser to ask the database for beyond the id/description text it
 * already has. */
export type ActivityDisplayItem = {
  /** React key + the id `markNotificationRead` targets when this card is
   * opened. For a merged item this is the newer (payment) row's id. */
  id: string;
  /** Every underlying notification id this card represents — 1 normally,
   * up to 3 for grouped enrollment/membership/payment. All of them get
   * marked read together. */
  ids: string[];
  type: string;
  category: NotificationCategory | null;
  title: string;
  subtitle: string | null;
  /** Amount and payment metadata, separate from the member/plan line. */
  secondaryLabel: string | null;
  createdAt: string;
  dayKey: string;
  dayLabel: string;
  unread: boolean;
  href: string | null;
  /** Lower-cased title + description(s) — what the search box matches
   * against. */
  searchText: string;
};

export type ActivityPage = {
  items: ActivityDisplayItem[];
  nextCursor: NotificationCursor | null;
};

/** How many rows a single fetch pulls — deliberately small: this is a
 * "Load more" feed, not a dump of the whole history (requirement 9). One
 * extra row is fetched to know whether a next page exists without a
 * separate count query. */
export const ACTIVITY_PAGE_SIZE = 20;

/** "2026-09-08" in the given timezone — the day-group key. */
function dayKeyInZone(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

/** "MONDAY, 8 SEPTEMBER". */
function dayLabelInZone(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  })
    .format(new Date(instant))
    .toUpperCase();
}

/**
 * Fetches, visibility-filters, target-resolves and groups one page of the
 * Notifications feed — shared by the page's own first load and the
 * `loadMoreNotifications` Server Action, so the two can never compute this
 * differently.
 *
 * Grouping (merging a plan_changed row with the payment that paid for it)
 * runs per fetched batch, not across the whole accumulated history — a pair
 * that happens to straddle a page boundary (the plan_changed row is the
 * oldest item of one page and its payment is the newest of the next) shows
 * as two separate cards rather than one merged card. Cosmetic only: no data
 * is lost, both still open the right member and both still mark read
 * correctly on their own.
 */
export async function buildActivityPage(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  viewer: NotificationViewer,
  branchId: string | null,
  timeZone: string,
  cursor: NotificationCursor | null,
): Promise<ActivityPage> {
  const rows = await listNotifications(
    supabase,
    organizationId,
    viewer.userId,
    branchId,
    ACTIVITY_PAGE_SIZE + 1,
    cursor,
  );

  const hasMore = rows.length > ACTIVITY_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, ACTIVITY_PAGE_SIZE) : rows;
  const visible = visibleNotifications(page, viewer);

  const branchSuffix = branchId ? `?branch=${branchId}` : "";
  const { hrefByNotificationId, paymentSubscriptionId, memberBySubscriptionId } = await resolveNotificationLinks(
    supabase,
    organizationId,
    visible,
    branchSuffix,
  );

  const grouped = mergeRelatedActivity(visible, paymentSubscriptionId, memberBySubscriptionId);
  const details = await loadActivityDetails(supabase, organizationId, grouped, paymentSubscriptionId);

  const items: ActivityDisplayItem[] = grouped.map((entry) => {
    const row = entry.kind === "single" ? entry.row : entry.primary;
    const target = entry.kind === "merged" ? entry.secondary : row;
    const sources = activitySources(entry);
    const presentation = presentActivity(entry, details);
    return {
      id: target.id,
      ids: sources.map((source) => source.id),
      type: row.type,
      category: categoryFor(row.type),
      title: presentation.title,
      subtitle: presentation.subtitle,
      secondaryLabel: presentation.metadata,
      createdAt: presentation.createdAt,
      dayKey: dayKeyInZone(presentation.createdAt, timeZone),
      dayLabel: dayLabelInZone(presentation.createdAt, timeZone),
      unread: sources.some((source) => !source.readAt),
      href: hrefByNotificationId.get(target.id)?.href ?? hrefByNotificationId.get(row.id)?.href ?? null,
      searchText: `${presentation.title} ${presentation.subtitle ?? ""} ${presentation.metadata ?? ""} ${sources.map((source) => `${source.title} ${source.description ?? ""}`).join(" ")}`.toLowerCase(),
    };
  });

  return {
    items,
    nextCursor: hasMore
      ? { createdAt: page[page.length - 1].created_at, id: page[page.length - 1].id }
      : null,
  };
}
