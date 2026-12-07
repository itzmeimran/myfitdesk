import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { zonedDayIso } from "@/core/dates/timezone";
import { listExpiryWatchMembers, type ExpiryWatchMember } from "./queries";
import {
  summarizeExpiryReminderEvidence,
  trackedReminderStatusToEvidence,
  whatsappStatusToExpiryEvidence,
  type ExpiryReminderEvidence,
  type ExpiryReminderEvidenceEvent,
} from "./evidence";

/** Members stop getting a reminder button once they are this many days past expiry. */
export const REMINDER_GRACE_DAYS_AFTER_EXPIRY = 1;

export type ExpiryBoardMember = ExpiryWatchMember & {
  /** Strongest evidence attached to today's reminder lifecycle. */
  todayEvidence: ExpiryReminderEvidence;
  /** Strongest evidence on the latest recorded reminder day. */
  everEvidence: ExpiryReminderEvidence;
  /** The prefilled WhatsApp action applies to this member today. */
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
 * The three Expiry Watch lists with each member's reminder evidence. A contact
 * row proves only that staff opened WhatsApp. Queue and delivery stages come
 * from tracked reminders and whatsapp_messages. Today's state resets with the gym's day.
 */
export async function loadExpiryBoard(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timezone: string,
  expiredDays: number,
  upcomingDays: number,
  options?: Parameters<typeof listExpiryWatchMembers>[6],
): Promise<ExpiryBoard> {
  const { recentlyExpired, expiringSoon } = await listExpiryWatchMembers(
    supabase,
    organizationId,
    branchId,
    timezone,
    expiredDays,
    upcomingDays,
    options,
  );
  const members = [...recentlyExpired, ...expiringSoon];
  const rows = await attachExpiryEvidence(supabase, organizationId, timezone, members);
  return {
    today: rows.filter((m) => m.daysFromToday === 0),
    expired: rows.filter((m) => m.daysFromToday < 0),
    upcoming: rows.filter((m) => m.daysFromToday > 0),
  };
}

export async function attachExpiryEvidence(
  supabase: SupabaseClient<Database>, organizationId: string, timezone: string,
  members: ExpiryWatchMember[], todayIso = todayIsoInTimeZone(timezone),
): Promise<ExpiryBoardMember[]> {
  const evidenceEvents: ExpiryReminderEvidenceEvent[] = [];
  const subscriptionIds = members.map((m) => m.subscriptionId);

  if (subscriptionIds.length > 0) {
    const client = supabase as unknown as SupabaseClient;
    const [contacts, trackedReminders, messages] = await Promise.all([
      client
        .from("expiry_watch_contacts")
        .select("subscription_id, contact_date")
        .eq("organization_id", organizationId)
        .in("subscription_id", subscriptionIds),
      client
        .from("expiry_reminders")
        .select("subscription_id, scheduled_date, status")
        .eq("organization_id", organizationId)
        .eq("case_status", "active")
        .in("subscription_id", subscriptionIds)
        .in("status", ["manual_sent", "queued", "accepted", "sent", "delivered", "failed"]),
      client
        .from("whatsapp_messages")
        .select("subscription_id, status, created_at")
        .eq("organization_id", organizationId)
        .in("subscription_id", subscriptionIds)
        .in("template_key", ["membership_expiry", "membership_expired", "membership_expired_today"])
        .in("status", ["queued", "processing", "sent", "delivered", "read", "failed", "skipped"]),
    ]);

    // A deployment without migration 0120 simply shows nothing as opened.
    if (contacts.error && !isMissingTableError(contacts.error)) {
      throw new Error(`Failed to load reminder status: ${contacts.error.message}`);
    }
    for (const row of contacts.data ?? []) {
      evidenceEvents.push({
        subscriptionId: row.subscription_id,
        evidence: "opened",
        localDate: row.contact_date,
      });
    }
    if (trackedReminders.error && !isMissingTableError(trackedReminders.error)) {
      throw new Error(`Failed to load tracked reminder status: ${trackedReminders.error.message}`);
    }
    for (const row of trackedReminders.data ?? []) {
      if (!row.subscription_id) continue;
      const evidence = trackedReminderStatusToEvidence(row.status);
      if (!evidence) continue;
      evidenceEvents.push({
        subscriptionId: row.subscription_id,
        evidence,
        localDate: row.scheduled_date,
      });
    }
    for (const row of messages.data ?? []) {
      if (!row.subscription_id) continue;
      const evidence = whatsappStatusToExpiryEvidence(row.status);
      if (!evidence) continue;
      evidenceEvents.push({
        subscriptionId: row.subscription_id,
        evidence,
        // Associate the lifecycle with the day the reminder was created.
        localDate: zonedDayIso(row.created_at, timezone),
      });
    }
  }

  const evidenceBySubscription = summarizeExpiryReminderEvidence(evidenceEvents, todayIso);

  const decorate = (m: ExpiryWatchMember): ExpiryBoardMember => {
    const evidence = evidenceBySubscription.get(m.subscriptionId) ?? { today: "none" as const, ever: "none" as const };
    return {
      ...m,
      todayEvidence: evidence.today,
      everEvidence: evidence.ever,
      canRemind: remindWindowOpen(m.daysFromToday),
    };
  };

  return members.map(decorate);
}
