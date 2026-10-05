import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { NotificationRow } from "@/features/notifications/queries";
import type { PaymentSubscriptionMap } from "@/features/notifications/grouping";

export type NotificationTarget = { href: string };

export type NotificationLinkContext = {
  /** notification id -> where clicking it should go. Absent means "not
   * clickable" — either this type has no natural destination
   * (`csv_import_completed` is the one exception, handled below) or the
   * record it points at no longer resolves (a genuinely deleted row, or an
   * id from a deployment where this app never wrote one). */
  hrefByNotificationId: Map<string, NotificationTarget>;
  /** For grouping.ts: a payment notification's `entity_id` -> that
   * payment's `subscription_id`, when it has one. */
  paymentSubscriptionId: PaymentSubscriptionMap;
  memberBySubscriptionId: ReadonlyMap<string, string>;
};

/**
 * Resolves "where does clicking this notification go" for a page of rows,
 * in two batched queries (never one per row) — `member_subscriptions` and
 * `payments` are the only two entity types this app's notifications point
 * at that don't already carry a member id on the notification row itself.
 *
 * Every notification here was, per `visibility.ts`, already something this
 * viewer's RLS session may read — a `member_subscriptions`/`payments` row
 * that has since been deleted (never happens for a subscription; a payment
 * never is either) or that RLS no longer grants this viewer (a staff
 * member's own payments_select scope hasn't changed since the notification
 * was written) both degrade the same way: the id is simply missing from the
 * map, the notification renders without a link, and nothing throws.
 */
export async function resolveNotificationLinks(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  rows: readonly NotificationRow[],
  branchSuffix: string,
): Promise<NotificationLinkContext> {
  const subscriptionIds = new Set<string>();
  const paymentIds = new Set<string>();

  for (const row of rows) {
    if (!row.entity_id) continue;
    if (row.entity_type === "member_subscription") subscriptionIds.add(row.entity_id);
    if (row.entity_type === "payment") paymentIds.add(row.entity_id);
  }

  const [subscriptionsResult, paymentsResult] = await Promise.all([
    subscriptionIds.size > 0
      ? supabase
          .from("member_subscriptions")
          .select("id, member_id")
          .eq("organization_id", organizationId)
          .in("id", [...subscriptionIds])
      : Promise.resolve({ data: [] as { id: string; member_id: string }[], error: null }),
    paymentIds.size > 0
      ? supabase
          .from("payments")
          .select("id, member_id, subscription_id")
          .eq("organization_id", organizationId)
          .in("id", [...paymentIds])
      : Promise.resolve({
          data: [] as { id: string; member_id: string; subscription_id: string | null }[],
          error: null,
        }),
  ]);

  const memberBySubscriptionId = new Map<string, string>();
  for (const row of subscriptionsResult.data ?? []) {
    memberBySubscriptionId.set(row.id, row.member_id);
  }

  const memberByPaymentId = new Map<string, string>();
  const paymentSubscriptionId = new Map<string, string>();
  for (const row of paymentsResult.data ?? []) {
    memberByPaymentId.set(row.id, row.member_id);
    if (row.subscription_id) paymentSubscriptionId.set(row.id, row.subscription_id);
  }

  const hrefByNotificationId = new Map<string, NotificationTarget>();
  for (const row of rows) {
    const target = resolveOneTarget(row, memberBySubscriptionId, memberByPaymentId, branchSuffix);
    if (target) hrefByNotificationId.set(row.id, target);
  }

  return { hrefByNotificationId, paymentSubscriptionId, memberBySubscriptionId };
}

function resolveOneTarget(
  row: NotificationRow,
  memberBySubscriptionId: Map<string, string>,
  memberByPaymentId: Map<string, string>,
  branchSuffix: string,
): NotificationTarget | null {
  switch (row.entity_type) {
    case "member":
      return row.entity_id ? { href: `/dashboard/members/${row.entity_id}${branchSuffix}` } : null;

    case "member_subscription": {
      const memberId = row.entity_id ? memberBySubscriptionId.get(row.entity_id) : undefined;
      return memberId ? { href: `/dashboard/members/${memberId}${branchSuffix}` } : null;
    }

    case "payment": {
      if (!row.entity_id) return null;
      const memberId = memberByPaymentId.get(row.entity_id);
      if (!memberId) return null;
      // Deep-links straight to the receipt this notification is about —
      // MemberDetailPage reads `openPayment` and PaymentHistoryList opens
      // the matching ReceiptSheet automatically. Falls back to just the
      // member page if that payment isn't in their (capped) history list.
      const separator = branchSuffix ? "&" : "?";
      return { href: `/dashboard/members/${memberId}${branchSuffix}${separator}openPayment=${row.entity_id}` };
    }

    case "branch":
      // No per-branch detail page exists — `?branch=` is this app's own
      // convention for switching the active branch scope (see
      // BranchSwitchSheet), so this lands on the Branches list already
      // scoped to the one just added.
      return row.entity_id ? { href: `/dashboard/branches?branch=${row.entity_id}` } : null;

    default:
      // csv_import_completed carries no entity — the natural destination is
      // just the member list the import added rows to.
      if (row.type === "csv_import_completed") {
        return { href: `/dashboard/members${branchSuffix}` };
      }
      return null;
  }
}
