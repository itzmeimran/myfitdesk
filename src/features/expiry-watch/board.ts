import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { zonedDayIso } from "@/core/dates/timezone";
import { listExpiryWatchMembers, type ExpiryWatchMember } from "./queries";

/** Members stop getting a reminder button once they are this many days past expiry. */
export const REMINDER_GRACE_DAYS_AFTER_EXPIRY = 1;

export type ExpiryBoardMember = ExpiryWatchMember & {
  /** A reminder (manual tap or automatic message) went out today. */
  sentToday: boolean;
  /** Any reminder was ever sent for this membership. */
  everSent: boolean;
  /** The "Send WhatsApp reminder" button applies to this member today. */
  canRemind: boolean;
};

export type ExpiryBoard = {
  today: ExpiryBoardMember[];
  expired: ExpiryBoardMember[];
  upcoming: ExpiryBoardMember[];
};

/** The button shows from 7 days before expiry until one day after, then never. */
export function remindWindowOpen(daysFromToday: number): boolean {
  return daysFromToday >= -REMINDER_GRACE_DAYS_AFTER_EXPIRY;
}

/**
 * The three Expiry Watch lists with each member's reminder state. A reminder
 * counts as sent when a staff member tapped Send today (expiry_watch_contacts)
 * or when WhatsApp took an automatic message for the membership today. Because
 * "today" is part of the key, the state resets by itself every day.
 */
export async function loadExpiryBoard(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timezone: string,
  expiredDays: number,
  upcomingDays: number,
): Promise<ExpiryBoard> {
  const { recentlyExpired, expiringSoon } = await listExpiryWatchMembers(
    supabase,
    organizationId,
    branchId,
    timezone,
    expiredDays,
    upcomingDays,
  );
  const members = [...recentlyExpired, ...expiringSoon];
  const todayIso = todayIsoInTimeZone(timezone);

  const sentToday = new Set<string>();
  const everSent = new Set<string>();
  const subscriptionIds = members.map((m) => m.subscriptionId);

  if (subscriptionIds.length > 0) {
    const client = supabase as unknown as SupabaseClient;
    const [contacts, messages] = await Promise.all([
      client
        .from("expiry_watch_contacts")
        .select("subscription_id, contact_date")
        .eq("organization_id", organizationId)
        .in("subscription_id", subscriptionIds),
      client
        .from("whatsapp_messages")
        .select("subscription_id, created_at")
        .eq("organization_id", organizationId)
        .in("subscription_id", subscriptionIds)
        .in("template_key", ["membership_expiry", "membership_expired"])
        .in("status", ["queued", "processing", "sent", "delivered", "read"]),
    ]);

    // A deployment without migration 0120 simply shows nothing as sent.
    if (contacts.error && !isMissingTableError(contacts.error)) {
      throw new Error(`Failed to load reminder status: ${contacts.error.message}`);
    }
    for (const row of contacts.data ?? []) {
      everSent.add(row.subscription_id);
      if (row.contact_date === todayIso) sentToday.add(row.subscription_id);
    }
    for (const row of messages.data ?? []) {
      if (!row.subscription_id) continue;
      everSent.add(row.subscription_id);
      // The sending gym's calendar day, not the server's.
      if (zonedDayIso(row.created_at, timezone) === todayIso) sentToday.add(row.subscription_id);
    }
  }

  const decorate = (m: ExpiryWatchMember): ExpiryBoardMember => ({
    ...m,
    sentToday: sentToday.has(m.subscriptionId),
    everSent: everSent.has(m.subscriptionId),
    canRemind: remindWindowOpen(m.daysFromToday),
  });

  return {
    today: recentlyExpired.filter((m) => m.daysFromToday === 0).map(decorate),
    expired: recentlyExpired.filter((m) => m.daysFromToday < 0).map(decorate),
    upcoming: expiringSoon.map(decorate),
  };
}
