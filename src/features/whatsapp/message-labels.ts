import type { WhatsAppMessageRow } from "./queries";

/** Shared everywhere a message's status/origin/category needs a human label
 * — the message list, the detail sheet, and any future filter dropdown —
 * so none of them can describe the same value two different ways. */
export const STATUS_LABEL: Record<WhatsAppMessageRow["status"], string> = {
  queued: "Queued",
  processing: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
  // Never attempted and never charged — out of credits, so nothing reached
  // Meta. Deliberately worded as its own thing rather than folded into
  // "Failed", which would read as a delivery problem.
  skipped: "Not sent",
};

export const ORIGIN_LABEL: Record<WhatsAppMessageRow["origin"], string> = {
  single: "Manual message",
  bulk: "Bulk campaign",
  cron_reminder: "Membership expiry",
  auto_receipt: "Payment receipt",
  auto_invoice: "Product invoice",
  auto_welcome: "Member welcome",
  owner_notification: "Owner automation",
  webhook_inbound: "Inbound",
};

export const CATEGORY_LABEL: Record<WhatsAppMessageRow["category"], string> = {
  utility: "Utility",
  marketing: "Marketing",
  authentication: "Authentication",
};

export const STATUS_FILTER_OPTIONS: { value: WhatsAppMessageRow["status"] | "all"; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "queued", label: "Queued" },
  { value: "processing", label: "Sending" },
  { value: "sent", label: "Sent" },
  { value: "delivered", label: "Delivered" },
  { value: "read", label: "Read" },
  { value: "failed", label: "Failed" },
  { value: "skipped", label: "Not sent" },
];

export const ORIGIN_FILTER_OPTIONS: { value: WhatsAppMessageRow["origin"] | "all"; label: string }[] = [
  { value: "all", label: "Any trigger" },
  { value: "single", label: "Manual message" },
  { value: "bulk", label: "Bulk campaign" },
  { value: "cron_reminder", label: "Membership expiry" },
  { value: "auto_receipt", label: "Payment receipt" },
  { value: "auto_invoice", label: "Product invoice" },
  { value: "auto_welcome", label: "Member welcome" },
  { value: "owner_notification", label: "Owner automation" },
  { value: "webhook_inbound", label: "Inbound" },
];

export const CATEGORY_FILTER_OPTIONS: { value: WhatsAppMessageRow["category"] | "all"; label: string }[] = [
  { value: "all", label: "Utility & Marketing" },
  { value: "utility", label: "Utility" },
  { value: "marketing", label: "Marketing" },
  { value: "authentication", label: "Authentication" },
];
