/**
 * Shared status-pill coloring for every status string in the schema
 * (member/subscription "Active"/"Expiring"/"Expired", `member_subscriptions.
 * status`, `payments.status`, `membership_plans.status`,
 * `staff_invitations.status`). Three tiers, same logic the design's own
 * `statusStyle()` uses for member status: a strong ink-on-paper pill for
 * "this term is over" (expired), an accent pill for "needs attention"
 * (expiring / awaiting confirmation / on hold / an invite still pending),
 * and a quiet sand pill for everything else — normal-positive states and
 * de-emphasized/inactive ones alike.
 */
export function statusPillClass(status: string): string {
  switch (status.toLowerCase().replace(/\s+/g, "_")) {
    case "expired":
      return "bg-ink text-paper";
    case "expiring":
    case "pending_confirmation":
    case "pending":
    case "frozen":
      return "bg-accent/8 text-accent";
    case "cancelled":
    case "refunded":
    case "archived":
    case "revoked":
    case "no_plan":
      return "bg-sand text-mute";
    default:
      // "active", "succeeded", "accepted", and anything else not called
      // out above.
      return "bg-sand text-ink";
  }
}
