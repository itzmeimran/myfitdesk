import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";
import { DEFAULT_MEMBERS_PAGE_SIZE, resolveMembersPageSize } from "./member-page-size";
import { DEFAULT_WHATSAPP_HISTORY_PAGE_SIZE, resolveWhatsAppHistoryPageSize } from "./whatsapp-page-size";

export type UserPreferences = {
  bellShowExpiring: boolean;
  bellShowPendingPayments: boolean;
  showPlanUsageWidget: boolean;
  /** Masks the money figures on Overview's Collected card for this viewer
   * (migration 0070). Presentation only — it hides numbers this person is
   * already allowed to see, and never grants access to ones they aren't. */
  hideFinancialAmounts: boolean;
  membersPageSize: number;
  whatsappHistoryPageSize: number;
};

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  bellShowExpiring: true,
  bellShowPendingPayments: true,
  showPlanUsageWidget: true,
  hideFinancialAmounts: false,
  membersPageSize: DEFAULT_MEMBERS_PAGE_SIZE,
  whatsappHistoryPageSize: DEFAULT_WHATSAPP_HISTORY_PAGE_SIZE,
};

/**
 * This user's own preferences (migration 0057) — never another user's, by
 * construction: RLS on `user_preferences` only ever returns the caller's own
 * row (`user_id = auth.uid()`), so `userId` here is who we're asking for,
 * not an authorization check.
 *
 * No row means "never saved one yet" — not an error, same lazy-row
 * convention `notification_preferences` already uses (see
 * getNotificationPreferences): a brand-new user, or one signed in before
 * this table existed, gets sensible defaults with no backfill needed.
 */
export async function getUserPreferences(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<UserPreferences> {
  const { data, error } = await supabase
    .from("user_preferences")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    // Migration 0057 may not be applied yet on this deployment — degrade to
    // defaults rather than taking down every page that reads this.
    if (isMissingTableError(error)) return DEFAULT_USER_PREFERENCES;
    throw new Error(`Failed to load preferences: ${error.message}`);
  }

  if (!data) return DEFAULT_USER_PREFERENCES;

  return {
    bellShowExpiring: data.bell_show_expiring,
    bellShowPendingPayments: data.bell_show_pending_payments,
    showPlanUsageWidget: data.show_plan_usage_widget,
    // Migration 0070 may not be applied yet. `select("*")` simply omits the
    // column rather than failing, so the row is otherwise usable — fall back
    // to the default (visible) instead of losing every other preference on
    // this row to a fallback that would throw all five away.
    hideFinancialAmounts: data.hide_financial_amounts ?? false,
    membersPageSize: resolveMembersPageSize(undefined, data.members_page_size),
    whatsappHistoryPageSize: resolveWhatsAppHistoryPageSize(data.whatsapp_history_page_size),
  };
}
