import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { NotificationRow } from "@/features/notifications/queries";
import { visibleNotifications, type NotificationViewer } from "@/features/notifications/visibility";
import { resolveNotificationLinks } from "@/features/notifications/targets";
import { mergeRelatedActivity } from "@/features/notifications/grouping";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { zonedDayIso } from "@/core/dates/timezone";

/** What a payment-type activity row needs to render like a real Transactions
 * row (member name, amount, method, status) rather than just the plain
 * "Payment received / ₹2,800.00" text every other notification type gets. */
export type OverviewActivityPayment = {
  memberName: string;
  amountMinor: number;
  currency: string;
  method: string;
  status: "pending_confirmation" | "succeeded" | "cancelled" | "refunded" | "voided";
};

export type OverviewActivityItem = {
  /** React key + what `href` was resolved for. */
  id: string;
  type: string;
  title: string;
  subtitle: string | null;
  /** Only set for a merged plan_changed + payment_received pair (see
   * grouping.ts) — the payment side's own title, shown as a second line. */
  secondaryLabel: string | null;
  createdAt: string;
  unread: boolean;
  href: string | null;
  /** Present only for an un-merged `payment_received`/`payment_refunded`
   * row — a merged card already carries its amount in `subtitle`. */
  payment: OverviewActivityPayment | null;
};

/**
 * Builds Overview's "Recent activity" rows from the raw notification page it
 * already fetched — reusing the exact same visibility filter, link
 * resolution and plan/payment merge the dedicated Notifications page uses
 * (`resolveNotificationLinks`, `mergeRelatedActivity`), so a row here and the
 * same row there can never point somewhere different or disagree about who
 * may see it. What's added on top, specific to this card, is a small bounded
 * lookup (at most `limit` rows) that turns a bare "Payment received /
 * ₹2,800.00" into the member/amount/method/status a Payments-screen row
 * actually shows.
 *
 * **Scoped to today only**, in the branch's own timezone (not the server's
 * UTC date — the same class of bug P0.1 fixed everywhere else in this app).
 * Overview is a landing screen, not a history browser; "View all" already
 * goes to /dashboard/notifications for anything older.
 */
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
  const { hrefByNotificationId, paymentSubscriptionId } = await resolveNotificationLinks(
    supabase,
    organizationId,
    visible,
    branchSuffix,
  );
  const merged = mergeRelatedActivity(visible, paymentSubscriptionId).slice(0, limit);

  const paymentIds = new Set<string>();
  for (const entry of merged) {
    if (
      entry.kind === "single" &&
      entry.row.entity_type === "payment" &&
      entry.row.entity_id &&
      (entry.row.type === "payment_received" || entry.row.type === "payment_refunded")
    ) {
      paymentIds.add(entry.row.entity_id);
    }
  }
  const paymentDetails = await loadPaymentEnrichment(supabase, [...paymentIds]);

  return merged.map((entry) => {
    if (entry.kind === "single") {
      const row = entry.row;
      return {
        id: row.id,
        type: row.type,
        title: row.title,
        subtitle: row.description ?? null,
        secondaryLabel: null,
        createdAt: row.created_at,
        unread: !row.readAt,
        href: hrefByNotificationId.get(row.id)?.href ?? null,
        payment: row.entity_id ? paymentDetails.get(row.entity_id) ?? null : null,
      };
    }
    // Merged: the plan_changed row (already stating "{plan} — {amount}")
    // supplies the headline, the payment row's own title becomes the
    // secondary line — matching build-activity-page.ts's own merge shape.
    return {
      id: entry.secondary.id,
      type: entry.primary.type,
      title: entry.primary.title,
      subtitle: entry.primary.description ?? null,
      secondaryLabel: entry.secondary.title,
      createdAt: entry.secondary.created_at,
      unread: !entry.secondary.readAt || !entry.primary.readAt,
      href: hrefByNotificationId.get(entry.secondary.id)?.href ?? null,
      payment: null,
    };
  });
}

/** Bounded (never more than the card's own row limit) — one `payments`
 * fetch plus one `members` fetch, matching the exact pattern the
 * Transactions page itself uses to resolve names next to a payment id.
 * Swallows any error rather than throwing: worst case a payment row falls
 * back to its plain notification text, never a broken Overview. */
async function loadPaymentEnrichment(
  supabase: SupabaseClient<Database>,
  paymentIds: string[],
): Promise<Map<string, OverviewActivityPayment>> {
  const map = new Map<string, OverviewActivityPayment>();
  if (paymentIds.length === 0) return map;

  const { data: payments, error } = await supabase
    .from("payments")
    .select("id, member_id, amount_minor, currency, method, status")
    .in("id", paymentIds);
  if (error || !payments || payments.length === 0) return map;

  const memberIds = [...new Set(payments.map((p) => p.member_id))];
  const { data: members } = await supabase
    .from("members")
    .select("id, first_name, last_name")
    .in("id", memberIds);
  const nameById = new Map(
    (members ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );

  for (const p of payments) {
    map.set(p.id, {
      memberName: nameById.get(p.member_id) ?? "Member",
      amountMinor: p.amount_minor,
      currency: p.currency,
      method: p.method,
      status: p.status,
    });
  }
  return map;
}
