import type { NotificationRow } from "@/features/notifications/queries";

/**
 * Folds a plan-change notification together with the payment notification
 * that immediately paid for it, so the activity feed reads as one event
 * ("Membership renewed / Monthly Plan — ₹2,000 / Payment received") instead
 * of two.
 *
 * Why these two, specifically: selling or renewing a membership
 * (`sellMembershipCore`/`renewMembershipCore`, and the UPI-confirmation
 * path in `renewal-intent.ts`) always writes a `plan_changed` notification
 * for the new term, and — in the very same request, moments later —
 * `recordPaymentCore`/`confirmPayment` write a `payment_received`
 * notification for the money that bought it. Nothing in the `notifications`
 * table itself links the two rows; the join is `payments.subscription_id`,
 * which the caller resolves in one batched query (see targets.ts) and hands
 * in here as `paymentSubscriptionId`.
 *
 * This is presentation-only — the backend keeps recording both events
 * exactly as before (CLAUDE.md's own audit trail / notification history is
 * untouched), and both underlying ids are still carried on the merged item
 * so marking it read marks both.
 *
 * Two payments can be recorded against the very same subscription id on
 * different days (an initial deposit, then the balance a week later) — only
 * the first of those has a `plan_changed` row to merge with. Matching
 * purely on subscription id would wrongly reattach a chronologically
 * distant plan_changed row to that second payment, so a merge additionally
 * requires the two rows to have landed within a couple of minutes of each
 * other — comfortably wider than "two awaits in the same request" and far
 * narrower than "a week apart".
 */
const MERGE_WINDOW_MS = 5 * 60 * 1000;

export type MergedActivityItem =
  | { kind: "single"; row: NotificationRow }
  | { kind: "merged"; primary: NotificationRow; secondary: NotificationRow };

/** `entity_id` (a payment id) -> that payment's `subscription_id`, when it
 * has one — resolved by the caller with a single batched query. */
export type PaymentSubscriptionMap = ReadonlyMap<string, string>;

export function mergeRelatedActivity(
  rows: readonly NotificationRow[],
  paymentSubscriptionId: PaymentSubscriptionMap,
): MergedActivityItem[] {
  // Keyed by subscription id (the plan_changed row's own entity_id) so a
  // payment can look its plan_changed partner up in one hop. Rows are
  // newest-first; a subscription is only ever created once, so there is at
  // most one plan_changed row per subscription id in practice.
  const planChangeBySubscriptionId = new Map<string, NotificationRow>();
  for (const row of rows) {
    if (row.type === "plan_changed" && row.entity_type === "member_subscription" && row.entity_id) {
      if (!planChangeBySubscriptionId.has(row.entity_id)) {
        planChangeBySubscriptionId.set(row.entity_id, row);
      }
    }
  }

  const consumed = new Set<string>();
  const result: MergedActivityItem[] = [];

  for (const row of rows) {
    if (consumed.has(row.id)) continue;

    if (row.type === "payment_received" && row.entity_type === "payment" && row.entity_id) {
      const subscriptionId = paymentSubscriptionId.get(row.entity_id);
      const planRow = subscriptionId ? planChangeBySubscriptionId.get(subscriptionId) : undefined;
      if (planRow && !consumed.has(planRow.id)) {
        const deltaMs = Math.abs(
          new Date(row.created_at).getTime() - new Date(planRow.created_at).getTime(),
        );
        if (deltaMs <= MERGE_WINDOW_MS) {
          consumed.add(planRow.id);
          consumed.add(row.id);
          result.push({ kind: "merged", primary: planRow, secondary: row });
          continue;
        }
      }
    }

    consumed.add(row.id);
    result.push({ kind: "single", row });
  }

  return result;
}
