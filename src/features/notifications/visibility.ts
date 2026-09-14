import type { Role } from "@/core/auth/permissions";
import { canHandlePayments } from "@/core/auth/permissions";
import type { NotificationType } from "@/features/notifications/create-notification";

/**
 * Which activity rows a given role may be shown.
 *
 * `notifications_select` (migrations 0016/0045) is scoped to the
 * organization and nothing finer — every member of a gym can read every
 * notification row. That is fine for most of them ("Member added", "Branch
 * added"), but **the payment ones carry the amount as their entire
 * description** (`formatMinor(...)` — see recordPaymentCore,
 * settleGatewayPayment and the confirm/refund actions), and a trainer is
 * deliberately given no payment data anywhere else in this app: P0.2
 * narrowed `payments_select` so a trainer session reads zero payment rows,
 * and `canHandlePayments` gates every payment surface in the UI.
 *
 * So an unfiltered activity feed hands a trainer a running log of the gym's
 * takings, one amount at a time, which is the thing that rule exists to
 * prevent. This filter closes that on the read path.
 *
 * **This is presentation, not enforcement, and the distinction matters
 * here.** Unlike `payments_select`, there is no RLS policy behind this — a
 * trainer calling PostgREST directly with their own token can still read
 * these rows. Narrowing the policy itself is the real fix and is a schema
 * change with its own migration; this stops the app from being the thing
 * that shows them. Do not treat the filter as a security boundary.
 */
const PAYMENT_NOTIFICATION_TYPES: ReadonlySet<string> = new Set<NotificationType>([
  "payment_received",
  "payment_refunded",
]);

export function canSeeNotificationType(type: string, role: Role): boolean {
  if (PAYMENT_NOTIFICATION_TYPES.has(type)) return canHandlePayments(role);
  return true;
}

/** Filters an activity list to what this role may be shown. Generic over the
 * row so it works on `NotificationRow` without this pure module having to
 * import a `server-only` one. */
export function visibleNotifications<T extends { type: string }>(items: T[], role: Role): T[] {
  return items.filter((n) => canSeeNotificationType(n.type, role));
}
