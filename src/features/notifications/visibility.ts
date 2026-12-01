import type { Role } from "@/core/auth/permissions";
import { canHandlePayments, canSeeFinancialReports } from "@/core/auth/permissions";
import type { NotificationType } from "@/features/notifications/create-notification";

/**
 * Which activity rows a given viewer may be shown.
 *
 * **`payment_received` / `payment_refunded` carry the formatted amount as
 * their entire description** (`formatMinor(...)` at all four sites that write
 * one), so an unfiltered feed is a running log of the gym's income. Staff
 * now have branch receipt/history access, but notification visibility stays
 * deliberately narrower to avoid branch-wide payment noise.
 *
 * This mirrors `notifications_select` as narrowed by **migration 0071**, and
 * the two must stay in step:
 *
 *   owner   — everything.
 *   staff   — every non-payment row, plus payment rows they recorded
 *             themselves. `created_by` is the notification-side twin of
 *             `payments.recorded_by`, and 0045's insert policy pins it to
 *             `auth.uid()`, so it means what it says.
 *   trainer — every non-payment row. No payment rows at all.
 *
 * Since 0071 the database enforces this, which is what makes the live toast
 * in UnreadNotificationsProvider safe too (Realtime evaluates RLS per
 * subscriber, so an amount a viewer may not see is never delivered). This
 * module is now the second lock rather than the only one — keep it anyway:
 * it keeps a deployment whose migration has not been applied yet from
 * rendering those rows, and it is what the unit tests pin.
 *
 * **`plan_changed` is deliberately NOT restricted** even though it also
 * carries money ("Monthly — ₹2,800.00"). A trainer already has branch-scoped
 * read on `member_subscriptions`, which carries `price_minor` outright (0005
 * kept that on purpose), so hiding a membership price here would cost real
 * UX for no security gain. Payments are different in kind: 0025 denies a
 * trainer every payment row, so the feed was the only place those amounts
 * were still reachable.
 *
 * If a new notification type carries an amount a non-owner cannot otherwise
 * read, add it to the set below **and** to the type list in migration 0071's
 * policy. Neither one alone is the fix.
 */
const PAYMENT_NOTIFICATION_TYPES: ReadonlySet<string> = new Set<NotificationType>([
  "payment_received",
  "payment_refunded",
  "payment_edited",
  "payment_voided",
]);

/** Who is looking. `userId` is only consulted for the deliberately narrower
 * staff notification rule; receipt/history access is branch-wide. */
export type NotificationViewer = { role: Role; userId: string };

/** The columns visibility depends on — narrow on purpose so this stays a pure
 * module that a Client Component and a test can both import. */
export type VisibilityFields = { type: string; created_by?: string | null };

export function canSeeNotification(row: VisibilityFields, viewer: NotificationViewer): boolean {
  if (row.type === "k90_network_deferred" || row.type === "k90_network_confirmed") return viewer.role === "owner";
  if (!PAYMENT_NOTIFICATION_TYPES.has(row.type)) return true;
  // Owner sees gym-wide money everywhere else in this app; the feed is no
  // different.
  if (canSeeFinancialReports(viewer.role)) return true;
  // Trainer has no payment access at all — not even one amount at a time.
  if (!canHandlePayments(viewer.role)) return false;
  // Notifications remain recorder-only for staff even though receipt/history
  // reads are branch-wide. A gateway settlement has `created_by` null (no
  // signed-in user), so it belongs to nobody and stays owner-only.
  return (row.created_by ?? null) === viewer.userId;
}

/** Filters an activity list to what this viewer may be shown. */
export function visibleNotifications<T extends VisibilityFields>(
  items: T[],
  viewer: NotificationViewer,
): T[] {
  return items.filter((row) => canSeeNotification(row, viewer));
}
