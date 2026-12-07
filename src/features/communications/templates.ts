import type { BulkReminderCategory } from "@/core/membership/status";

export function reminderTemplateKey(category: BulkReminderCategory, managed: boolean) {
  if (category === "expiring_soon") return "membership_expiry";
  if (category === "due" && !managed) return "membership_due";
  return "membership_expired";
}

export type CommunicationChannel = "sms" | "whatsapp";

export const BULK_CATEGORIES: readonly BulkReminderCategory[] = ["due", "expiring_soon", "expired"];

export const BULK_CATEGORY_LABELS: Record<BulkReminderCategory, string> = {
  due: "Members whose membership expired yesterday",
  expiring_soon: "Expiring Soon",
  expired: "Expired",
};

export const BULK_CATEGORY_HINTS: Record<BulkReminderCategory, string> = {
  due: "Membership coverage ended yesterday.",
  expiring_soon: "Still active, ending within the next 7 days.",
  expired: "Membership has ended outside the renewal due window.",
};

/**
 * The standard message per category, exactly as specified — with
 * {{member_name}}/{{gym_name}}/{{branch_name}}/{{expiry_date}}/{{plan_name}}
 * placeholders. This is the text shown in the confirmation-modal preview and
 * recorded onto bulk_communication_runs.message_template; it is NOT what
 * gets transmitted by either provider (SMS/WhatsApp only ever send a
 * pre-approved external template — see core/sms/config.ts and
 * features/whatsapp/templates.ts) — it's what this app can control, and an
 * owner can override it in the bulk-communication screen (migration 0059,
 * bulk_message_templates) even though the change only affects the preview
 * and audit trail, not the provider's own approved wording.
 */
export const DEFAULT_BULK_MESSAGES: Record<BulkReminderCategory, string> = {
  expiring_soon:
    "Hi {{member_name}}, your {{gym_name}} membership is expiring on {{expiry_date}}. Please renew your membership to continue your fitness journey. Thank you!",
  expired:
    "Hi {{member_name}}, your {{gym_name}} membership expired on {{expiry_date}}. Please renew your membership to continue your workouts. Thank you!",
  due: "Hi {{member_name}}, your {{gym_name}} membership is due for renewal. Please renew your membership to continue your workouts. Thank you!",
};

export type TemplateVars = {
  memberName: string;
  gymName: string;
  branchName: string;
  expiryDate: string;
  planName: string;
};

const PLACEHOLDER = /\{\{\s*(member_name|gym_name|branch_name|expiry_date|plan_name)\s*\}\}/g;

/** Fills every {{...}} placeholder in a template with a real value. Used for
 * both the confirmation-modal preview and the snapshot stored on the run. */
export function renderBulkMessage(template: string, vars: TemplateVars): string {
  return template.replace(PLACEHOLDER, (_match, key: string) => {
    switch (key) {
      case "member_name":
        return vars.memberName;
      case "gym_name":
        return vars.gymName;
      case "branch_name":
        return vars.branchName;
      case "expiry_date":
        return vars.expiryDate;
      case "plan_name":
        return vars.planName;
      default:
        return "";
    }
  });
}
