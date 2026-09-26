import {
  PendingIcon,
  SingleCheckIcon,
  DoubleCheckIcon,
  FailedIcon,
  type IconType,
} from "@/core/ui/icons";

/**
 * Message-delivery status treatment for WhatsApp Message History
 * (`WhatsAppMessagesTable`) — the one place in the app this shape is used.
 * Centralized here, next to `statusPillClass`, rather than inline in the
 * table component, so a future status-bearing list (SMS history, if one is
 * ever built) reuses the exact same tones instead of inventing its own.
 *
 * Deliberately "very light tint + a clear badge", not a saturated row
 * fill: `rowTintClass` is a 4%-opacity wash (barely visible, scanning aid
 * only) and `badgeClass` carries the actual color contrast a reader needs.
 * `read`/`delivered` reuse the semantic `--positive` token (the same green
 * Financial Reports already uses for a succeeded payment); `failed` reuses
 * the app's existing accent "needs attention" tone rather than a new
 * alarming red, per the "noticeable, not alarming" instruction.
 */
export function whatsappMessageStatusStyle(
  status: "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped",
): { badgeClass: string; rowTintClass: string; icon: IconType } {
  switch (status) {
    case "read":
      return { badgeClass: "bg-positive/12 text-positive", rowTintClass: "bg-positive/[0.04]", icon: DoubleCheckIcon };
    case "delivered":
      return { badgeClass: "bg-positive/8 text-positive", rowTintClass: "bg-positive/[0.03]", icon: DoubleCheckIcon };
    case "sent":
      return { badgeClass: "bg-sand text-ink", rowTintClass: "", icon: SingleCheckIcon };
    case "processing":
      return { badgeClass: "bg-accent/8 text-accent", rowTintClass: "", icon: PendingIcon };
    case "queued":
      return { badgeClass: "bg-sand text-mute", rowTintClass: "", icon: PendingIcon };
    case "failed":
      return { badgeClass: "bg-accent/10 text-accent", rowTintClass: "bg-accent/[0.04]", icon: FailedIcon };
    case "skipped":
      return { badgeClass: "bg-sand text-mute2", rowTintClass: "", icon: PendingIcon };
  }
}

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
    case "disabled":
    case "no_plan":
      return "bg-sand text-mute";
    default:
      // "active", "succeeded", "accepted", and anything else not called
      // out above.
      return "bg-sand text-ink";
  }
}
