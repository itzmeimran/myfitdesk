import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { deriveMemberStatus, pickCurrentTerm, daysBetweenIso, todayIsoInTimeZone } from "@/core/membership/status";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { getMemberAvatarUrls } from "@/core/storage/avatar-storage";

/**
 * One member with a membership close enough to today to matter on the
 * Expiry Watch page. `daysFromToday` is signed — negative means the
 * membership already lapsed that many days ago, positive means it expires
 * that many days from now, 0 means today.
 */
export type ExpiryWatchMember = {
  memberId: string;
  subscriptionId: string;
  name: string;
  avatarUrl: string | null;
  phone: string | null;
  planName: string | null;
  endDate: string;
  daysFromToday: number;
  /** Whether a WhatsApp message about *this* term (subscription_id) has
   * already been accepted by the messaging system — a genuine `sent`/
   * `delivered`/`read` row, never `failed`/`skipped`/`processing`. Keyed on
   * subscription_id rather than member_id so this naturally resets the
   * moment the member renews (a new term is a new subscription_id) without
   * needing to clear anything by hand. */
  whatsAppSent: boolean;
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
 * independent of the org's grace period. The upcoming window matches
 * the Overview's EXPIRING_SOON_DAYS (see core/membership/status.ts).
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
    .select("id, first_name, last_name, phone_e164, avatar_path, avatar_url")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "active")
    .is("deleted_at", null);
  if (membersError) throw new Error(`Failed to load members: ${membersError.message}`);
  if (!members || members.length === 0) return result;

  const { data: subs, error: subsError } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, plan_name_snapshot, start_date, end_date, status, group_id")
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

  const currentTermsByMember = new Map<string, NonNullable<typeof subs>[number]>();
  for (const m of members) {
    const terms = termsByMember.get(m.id) ?? [];
    const current = pickCurrentTerm(terms, todayIso);
    // A frozen term is paused, never expiring or expired, whatever its
    // end_date reads. A cancelled term never reaches here — pickCurrentTerm
    // only ever returns active/frozen/expired rows.
    //
    // This used to also require current.status === "expired" for the
    // Expired branch — but nothing in this app ever flips a row's stored
    // `status` from "active" to "expired" (see deriveMembershipStatus's own
    // doc comment in core/membership/status.ts); a genuinely lapsed term's
    // DB status is still "active", only its *derived* status reads
    // "Expired". That extra check was therefore never true for any real
    // member, which silently emptied "Recently expired" on this page while
    // the Overview tile (built on isLapsedTerm, which already accounts for
    // this) kept counting them correctly — exactly the Overview/Expiry
    // Watch mismatch this was reported as.
    const status = deriveMemberStatus(terms, todayIso);
    if (current && (status === "Expiring" || status === "Expired")) {
      currentTermsByMember.set(m.id, current);
    }
  }

  // A genuine send — accepted, delivered or read, never a failed/skipped/
  // still-processing attempt — for any of these members' *current* terms.
  // Deliberately not filtered by `origin`: a manual send from this page and
  // an automatic cron reminder both count as "this member has been told".
  const currentSubscriptionIds = [...currentTermsByMember.values()].map((t) => t.id);
  const sentSubscriptionIds = new Set<string>();
  if (currentSubscriptionIds.length > 0) {
    const { data: sentRows } = await supabase
      .from("whatsapp_messages")
      .select("subscription_id")
      .eq("organization_id", organizationId)
      .in("subscription_id", currentSubscriptionIds)
      .in("status", ["sent", "delivered", "read"]);
    for (const r of sentRows ?? []) {
      if (r.subscription_id) sentSubscriptionIds.add(r.subscription_id);
    }
  }

  for (const m of members) {
    const current = currentTermsByMember.get(m.id);
    if (!current) continue;

    const daysFromToday = daysBetweenIso(todayIso, current.end_date);
    const row: ExpiryWatchMember = {
      memberId: m.id,
      subscriptionId: current.id,
      name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
      avatarUrl: null,
      phone: m.phone_e164,
      planName: current.plan_name_snapshot,
      endDate: current.end_date,
      daysFromToday,
      whatsAppSent: sentSubscriptionIds.has(current.id),
    };

    if (daysFromToday <= 0) {
      if (-daysFromToday <= recentlyExpiredDays) result.recentlyExpired.push(row);
    } else if (daysFromToday <= upcomingDays) {
      result.expiringSoon.push(row);
    }
  }

  // Resolve photos only for members shown in either expiry section.
  const visibleMembers = [...result.recentlyExpired, ...result.expiringSoon];
  const avatarPaths = new Map(members.map((m) => [m.id, m.avatar_path ?? m.avatar_url]));
  const avatarUrls = await getMemberAvatarUrls(
    supabase,
    organizationId,
    visibleMembers.map((m) => avatarPaths.get(m.memberId)),
  );
  visibleMembers.forEach((m, index) => { m.avatarUrl = avatarUrls[index]; });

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
 *
 * "Connected" here means "a sender is resolvable" — the gym's own WABA OR
 * MyFitDesk's managed sender (`resolveWhatsAppSender`, the exact function
 * the actual send path calls) — not a bare `status === 'connected'` check.
 * That bare check only ever matched a gym's own Embedded Signup connection,
 * so under the "MyFitDesk sends on your behalf" default sender mode this
 * card would have permanently read "not connected" for every gym even while
 * their automated reminders were genuinely sending via the managed sender —
 * the same mistake `resolveAutoNotificationState` (features/whatsapp/
 * auto-notifications.ts) already avoids, mirrored here so the two can't
 * disagree about whether automation is actually running.
 */
export async function getExpiryWatchAutomationSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<ExpiryWatchAutomationSummary> {
  const sender = await resolveWhatsAppSender(supabase, organizationId);
  if (sender.mode === "none") return DISABLED_SUMMARY;

  const { data, error } = await supabase
    .from("whatsapp_integrations")
    .select("auto_notifications_enabled, expired_reminder_enabled, expiry_reminder_enabled, expiry_reminder_days")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return DISABLED_SUMMARY;
    throw new Error(`Failed to load the WhatsApp connection: ${error.message}`);
  }
  // A sender resolved (own WABA or managed) but this org has never saved
  // reminder settings at all -- nothing to read, so default to disabled
  // rather than assuming on, same reasoning as resolveAutoNotificationState.
  if (!data) return DISABLED_SUMMARY;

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
