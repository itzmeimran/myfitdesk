import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { pickCurrentTerm, daysBetweenIso, todayIsoInTimeZone } from "@/core/membership/status";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { getWhatsAppCreditSummary } from "@/features/whatsapp/credits";

/**
 * One member with a membership close enough to today to matter on the
 * Expiry Watch page. `daysFromToday` is signed — negative means the
 * membership already lapsed that many days ago, positive means it expires
 * that many days from now, 0 means today.
 */
export type ExpiryWatchMember = {
  memberId: string;
  name: string;
  phone: string | null;
  planName: string | null;
  endDate: string;
  daysFromToday: number;
};

export type ExpiryWatchLists = {
  recentlyExpired: ExpiryWatchMember[];
  expiringSoon: ExpiryWatchMember[];
};

/**
 * Every member on this branch whose *current* term (pickCurrentTerm — the
 * exact same resolver the Members list and Overview tiles use) lapsed
 * within the last `recentlyExpiredDays` days, or is still live and ending
 * within the next `upcomingDays` — this page's own pair of fixed windows,
 * deliberately independent of the org's grace period and of
 * EXPIRING_SOON_DAYS (see core/membership/status.ts).
 *
 * "Without renewal" falls out of `pickCurrentTerm` for free: a member who
 * has already renewed has a live (or booked) later term, which
 * `pickCurrentTerm` prefers over the lapsed one, so a renewed member's old
 * term never surfaces here at all. A `frozen` term is excluded outright —
 * freezing pauses the clock, so a paused membership is never "expiring".
 */
export async function listExpiryWatchMembers(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timezone: string,
  recentlyExpiredDays: number,
  upcomingDays: number,
): Promise<ExpiryWatchLists> {
  const todayIso = todayIsoInTimeZone(timezone);
  const result: ExpiryWatchLists = { recentlyExpired: [], expiringSoon: [] };

  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null);
  if (membersError) throw new Error(`Failed to load members: ${membersError.message}`);
  if (!members || members.length === 0) return result;

  const { data: subs, error: subsError } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, plan_name_snapshot, start_date, end_date, status")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .in(
      "member_id",
      members.map((m) => m.id),
    );
  if (subsError) throw new Error(`Failed to load memberships: ${subsError.message}`);

  const termsByMember = new Map<string, NonNullable<typeof subs>>();
  for (const s of subs ?? []) {
    const list = termsByMember.get(s.member_id);
    if (list) list.push(s);
    else termsByMember.set(s.member_id, [s]);
  }

  for (const m of members) {
    const terms = termsByMember.get(m.id) ?? [];
    const current = pickCurrentTerm(terms, todayIso);
    if (!current) continue;
    // A frozen term is paused, never expiring or expired, whatever its
    // end_date reads. A cancelled term never reaches here — pickCurrentTerm
    // only ever returns active/frozen/expired rows.
    if (current.status !== "active" && current.status !== "expired") continue;

    const daysFromToday = daysBetweenIso(todayIso, current.end_date);
    const row: ExpiryWatchMember = {
      memberId: m.id,
      name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
      phone: m.phone_e164,
      planName: current.plan_name_snapshot,
      endDate: current.end_date,
      daysFromToday,
    };

    if (daysFromToday < 0) {
      if (-daysFromToday <= recentlyExpiredDays) result.recentlyExpired.push(row);
    } else if (daysFromToday <= upcomingDays) {
      result.expiringSoon.push(row);
    }
  }

  // Longest-overdue first — the ones who have gone longest without renewing.
  result.recentlyExpired.sort((a, b) => a.endDate.localeCompare(b.endDate));
  // Soonest-expiring first — the most urgent renewal.
  result.expiringSoon.sort((a, b) => a.endDate.localeCompare(b.endDate));

  return result;
}

export type ExpiryWatchAutomationSummary = {
  connected: boolean;
  autoNotificationsEnabled: boolean;
  expiredReminderEnabled: boolean;
  expiryReminderEnabled: boolean;
  expiryReminderDays: number;
  creditBalance: number;
};

const DISABLED_SUMMARY: ExpiryWatchAutomationSummary = {
  connected: false,
  autoNotificationsEnabled: false,
  expiredReminderEnabled: false,
  expiryReminderEnabled: false,
  expiryReminderDays: 0,
  creditBalance: 0,
};

/**
 * What the Expiry Watch page needs to render its "Automatic WhatsApp" card
 * and its own expired-member toggle — one read, reused by the page and by
 * `setExpiredReminderEnabled` (actions.ts) so neither can disagree about
 * what's actually connected. Degrades to fully-disabled on a deployment
 * that hasn't applied migration 0069/0073 yet, same fallback shape as every
 * other "not yet migrated" check in this app.
 */
export async function getExpiryWatchAutomationSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<ExpiryWatchAutomationSummary> {
  const { data, error } = await supabase
    .from("whatsapp_integrations")
    .select("status, auto_notifications_enabled, expired_reminder_enabled, expiry_reminder_enabled, expiry_reminder_days")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return DISABLED_SUMMARY;
    throw new Error(`Failed to load the WhatsApp connection: ${error.message}`);
  }
  if (!data || data.status !== "connected") return DISABLED_SUMMARY;

  const { balance } = await getWhatsAppCreditSummary(supabase, organizationId);

  return {
    connected: true,
    autoNotificationsEnabled: data.auto_notifications_enabled,
    expiredReminderEnabled: data.expired_reminder_enabled,
    expiryReminderEnabled: data.expiry_reminder_enabled,
    expiryReminderDays: data.expiry_reminder_days,
    creditBalance: balance,
  };
}
