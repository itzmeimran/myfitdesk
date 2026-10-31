import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { getWhatsAppCreditRate, getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";

export type AutoNotificationState =
  | {
      enabled: true;
      creditBalance: number;
      expiryRemindersEnabled: boolean;
      reminderDays: number;
      receiptsEnabled: boolean;
    }
  | { enabled: false; reason: AutoNotificationBlockedReason };

export type AutoNotificationBlockedReason =
  | "not_connected"
  | "disabled"
  | "no_credits"
  | "unavailable";

/** One server-owned answer for whether automatic member WhatsApp messages
 * are connected, enabled and funded. Degrades closed on configuration/read
 * failures so a gym is never messaged or charged without an affirmative
 * setting. */
export async function resolveAutoNotificationState(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<AutoNotificationState> {
  const sender = await resolveWhatsAppSender(supabase, organizationId);
  if (sender.mode === "none") return { enabled: false, reason: "not_connected" };

  let { data: integration, error } = await supabase
    .from("whatsapp_integrations")
    .select("auto_notifications_enabled, expiry_reminder_enabled, expiry_reminder_days, receipt_enabled")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error && isMissingColumnError(error)) {
    const legacy = await supabase
      .from("whatsapp_integrations")
      .select("auto_notifications_enabled, expiry_reminder_enabled, expiry_reminder_days")
      .eq("organization_id", organizationId)
      .maybeSingle();
    error = legacy.error;
    integration = legacy.data ? { ...legacy.data, receipt_enabled: true } : null;
  }

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return { enabled: false, reason: "unavailable" };
    return { enabled: false, reason: "unavailable" };
  }
  if (!integration || !integration.auto_notifications_enabled) return { enabled: false, reason: "disabled" };

  const [{ balance }, rate] = await Promise.all([
    getWhatsAppCreditSummary(supabase, organizationId),
    getWhatsAppCreditRate(supabase, "utility"),
  ]);
  if (balance < rate) return { enabled: false, reason: "no_credits" };

  return {
    enabled: true,
    creditBalance: balance,
    expiryRemindersEnabled: integration.expiry_reminder_enabled,
    reminderDays: integration.expiry_reminder_days,
    receiptsEnabled: integration.receipt_enabled ?? true,
  };
}
