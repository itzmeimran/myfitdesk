import type { NotificationType } from "@/features/notifications/create-notification";

/**
 * The three real groupings the seven `NotificationType`s actually fall
 * into — used by the Notifications page's filter dropdown. Deliberately
 * NOT the richer "Expiry / Reminders" bucket a generic notifications UI
 * might have: an expiring/expired membership is never itself a row in the
 * `notifications` table (it's computed live for the "Needs attention"
 * section from `member_subscriptions`, see dashboard/queries.ts), so a
 * filter for it would silently match nothing in the activity feed below.
 */
export type NotificationCategory = "membership" | "payment" | "system";

export const NOTIFICATION_CATEGORY: Record<NotificationType, NotificationCategory> = {
  k90_network_deferred: "system",
  k90_network_confirmed: "system",
  member_added: "membership",
  member_transferred: "membership",
  plan_changed: "membership",
  payment_received: "payment",
  payment_refunded: "payment",
  payment_edited: "payment",
  payment_voided: "payment",
  branch_added: "system",
  csv_import_completed: "system",
};

export const CATEGORY_LABEL: Record<NotificationCategory, string> = {
  membership: "Memberships",
  payment: "Payments",
  system: "System",
};

/** `null` for a type this build doesn't know about yet (forward-compat with
 * a notification type added later and not yet wired into this map) — such a
 * row still shows under "All", it just won't match a specific category. */
export function categoryFor(type: string): NotificationCategory | null {
  return (NOTIFICATION_CATEGORY as Record<string, NotificationCategory>)[type] ?? null;
}

export type ActivityFilter = "all" | "unread" | NotificationCategory;

export const ACTIVITY_FILTER_OPTIONS: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "membership", label: CATEGORY_LABEL.membership },
  { value: "payment", label: CATEGORY_LABEL.payment },
  { value: "system", label: CATEGORY_LABEL.system },
];
