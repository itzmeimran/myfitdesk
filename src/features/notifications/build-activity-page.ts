import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { listNotifications, type NotificationCursor, type NotificationRow } from "@/features/notifications/queries";
import { visibleNotifications, type NotificationViewer } from "@/features/notifications/visibility";
import { resolveNotificationLinks } from "@/features/notifications/targets";
import { mergeRelatedActivity } from "@/features/notifications/grouping";
import { categoryFor, type NotificationCategory } from "@/features/notifications/categories";
import {
  describePaymentNotification,
  loadPaymentNotificationDetails,
  type PaymentNotificationDetail,
} from "@/features/notifications/payment-detail";

/** One page's worth of already-fetched, filtered, linked and grouped
 * activity, ready for the client feed to render — nothing left for the
 * browser to ask the database for beyond the id/description text it
 * already has. */
export type ActivityDisplayItem = {
  /** React key + the id `markNotificationRead` targets when this card is
   * opened. For a merged item this is the newer (payment) row's id. */
  id: string;
  /** Every underlying notification id this card represents — 1 normally,
   * 2 for a merged plan_changed + payment_received pair. All of them get
   * marked read together. */
  ids: string[];
  type: string;
  category: NotificationCategory | null;
  title: string;
  subtitle: string | null;
  /** Only set for a merged item — the payment side's own title ("Payment
   * received"/"Payment confirmed"), shown as a second line under the
   * membership subtitle rather than replacing it. */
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
  const { hrefByNotificationId, paymentSubscriptionId } = await resolveNotificationLinks(
    supabase,
    organizationId,
    visible,
    branchSuffix,
  );

  const grouped = mergeRelatedActivity(visible, paymentSubscriptionId);

  // A payment notification only ever stored its amount. Look up who paid and
  // for what so the card can say it — one batched read for the whole page.
  const paymentIds = new Set<string>();
  for (const row of visible) {
    if (isPaymentNotification(row) && row.entity_id) paymentIds.add(row.entity_id);
  }
  const paymentDetails = await loadPaymentNotificationDetails(supabase, organizationId, [...paymentIds]);

  const items: ActivityDisplayItem[] = grouped.map((entry) => {
    if (entry.kind === "single") {
      return buildItem(entry.row, hrefByNotificationId, timeZone, paymentDetails);
    }
    // Merged: the plan_changed row supplies the title/subtitle, the payment
    // row supplies the secondary line, the newer (payment) row's own
    // timestamp/href/read state represents the whole card.
    const base = buildItem(entry.secondary, hrefByNotificationId, timeZone, paymentDetails);
    const paidBy = entry.secondary.entity_id
      ? paymentDetails.get(entry.secondary.entity_id)?.memberName
      : null;
    const planLine = entry.primary.description ?? null;
    return {
      ...base,
      ids: [entry.primary.id, entry.secondary.id],
      // The membership event is the story here — "Membership renewed" with
      // the payment folded in underneath, not the other way round — so the
      // merged card's own type/icon/category follow the plan_changed side.
      type: entry.primary.type,
      category: categoryFor(entry.primary.type) ?? base.category,
      title: entry.primary.title,
      subtitle: paidBy && planLine ? `${paidBy} · ${planLine}` : planLine,
      secondaryLabel: entry.secondary.title,
      unread: base.unread || !entry.primary.readAt,
      searchText: `${base.searchText} ${entry.primary.title} ${entry.primary.description ?? ""}`.toLowerCase(),
    };
  });

  return {
    items,
    nextCursor: hasMore
      ? { createdAt: page[page.length - 1].created_at, id: page[page.length - 1].id }
      : null,
  };
}

function isPaymentNotification(row: NotificationRow): boolean {
  return (
    (row.type === "payment_received" || row.type === "payment_refunded") && row.entity_type === "payment"
  );
}

function buildItem(
  row: NotificationRow,
  hrefByNotificationId: Map<string, { href: string }>,
  timeZone: string,
  paymentDetails: ReadonlyMap<string, PaymentNotificationDetail>,
): ActivityDisplayItem {
  const detail = isPaymentNotification(row) && row.entity_id ? paymentDetails.get(row.entity_id) : undefined;
  const subtitle = detail ? describePaymentNotification(row.type, detail) : (row.description ?? null);
  return {
    id: row.id,
    ids: [row.id],
    type: row.type,
    category: categoryFor(row.type),
    title: row.title,
    subtitle,
    secondaryLabel: null,
    createdAt: row.created_at,
    dayKey: dayKeyInZone(row.created_at, timeZone),
    dayLabel: dayLabelInZone(row.created_at, timeZone),
    unread: !row.readAt,
    href: hrefByNotificationId.get(row.id)?.href ?? null,
    searchText: `${row.title} ${subtitle ?? ""}`.toLowerCase(),
  };
}
