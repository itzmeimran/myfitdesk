import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type NotificationPreferences = {
  renewalRemindersEnabled: boolean;
  paymentRemindersEnabled: boolean;
  weeklyDigestEnabled: boolean;
  defaultChannel: "WhatsApp" | "SMS";
};

const DEFAULT_PREFERENCES: NotificationPreferences = {
  renewalRemindersEnabled: false,
  paymentRemindersEnabled: false,
  weeklyDigestEnabled: false,
  defaultChannel: "WhatsApp",
};

// No row means the organization has never saved preferences yet — that's
// not an error, it's just "everything off" (the column defaults anyway).
export async function getNotificationPreferences(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<NotificationPreferences> {
  const { data, error } = await supabase
    .from("notification_preferences")
    .select("*")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    // 42P01 = undefined_table: this org's Supabase project hasn't had
    // migration 0003 applied yet. Degrade to defaults rather than crashing
    // the whole Settings page over a feature that just isn't provisioned.
    if (error.code === "42P01") {
      return DEFAULT_PREFERENCES;
    }
    throw new Error(`Failed to load reminder preferences: ${error.message}`);
  }

  if (!data) {
    return DEFAULT_PREFERENCES;
  }

  return {
    renewalRemindersEnabled: data.renewal_reminders_enabled,
    paymentRemindersEnabled: data.payment_reminders_enabled,
    weeklyDigestEnabled: data.weekly_digest_enabled,
    defaultChannel: data.default_channel,
  };
}
