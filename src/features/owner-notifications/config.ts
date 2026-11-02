export const OWNER_NOTIFICATION_TYPES = [
  "daily_breif",
  "subscription_expiry_reminder",
  "owner_inactivity_reminder",
  "whatsapp_credits_low",
  "saas_subscription_receipt",
] as const;

export type OwnerNotificationType = (typeof OWNER_NOTIFICATION_TYPES)[number];

/**
 * The owner's morning "daily brief" is switched off for everyone (owner
 * decision 2026-11-02: not useful, and each send costs a Meta message). Nothing
 * is queued or sent while it is paused, whatever `daily_brief_enabled` says in
 * the database, and the setting is hidden in the app. Set
 * OWNER_DAILY_BRIEF_ENABLED=true to bring it back; the settings, template and
 * builder are untouched.
 */
export function isDailyBriefPaused(): boolean {
  return process.env.OWNER_DAILY_BRIEF_ENABLED !== "true";
}

export type OwnerNotificationTemplateConfig = {
  templateName: string;
  fallbackLanguage: string;
  destination: "dashboard" | "subscription" | "whatsapp_credits";
};

/**
 * Template category is intentionally absent. Dispatch reads Meta's live
 * definition so a MARKETING classification is never overwritten by a
 * hard-coded UTILITY guess.
 */
export const OWNER_NOTIFICATION_TEMPLATES: Record<OwnerNotificationType, OwnerNotificationTemplateConfig> = {
  saas_subscription_receipt: {
    templateName: "platform_purchase_confirmation",
    fallbackLanguage: "en",
    destination: "subscription",
  },
  daily_breif: {
    templateName: "daily_breif",
    fallbackLanguage: "en",
    destination: "dashboard",
  },
  subscription_expiry_reminder: {
    templateName: "subscription_expiry_reminder",
    fallbackLanguage: "en",
    destination: "subscription",
  },
  owner_inactivity_reminder: {
    templateName: "owner_inactivity_reminder",
    fallbackLanguage: "en",
    destination: "dashboard",
  },
  whatsapp_credits_low: {
    templateName: "whatsapp_credits_low",
    fallbackLanguage: "en",
    destination: "whatsapp_credits",
  },
};

export const INACTIVITY_MILESTONES = [3, 7, 14] as const;
/** Three milestone messages per refill, with no daily repeats. */
export const DEFAULT_CREDIT_THRESHOLDS = [50, 20, 0] as const;

export function isOwnerNotificationType(value: string | null | undefined): value is OwnerNotificationType {
  return OWNER_NOTIFICATION_TYPES.includes(value as OwnerNotificationType);
}
