import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { enqueueWhatsAppReminder } from "@/features/whatsapp/queue";
import { getWhatsAppCreditRate, getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { findRenewedTermKeys } from "@/features/subscriptions/renewed-members";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { addDaysIso, todayIsoInTimeZone, RECENTLY_EXPIRED_DAYS } from "@/core/membership/status";

/**
 * Discovery for the automated membership-expiry reminder ladder: decide who
 * is due a reminder today and queue one row each. Calls Meta for nothing —
 * that is the queue worker's job (queue.ts), and keeping the two apart is
 * what lets one cron invocation's work stay bounded.
 *
 * Lives here rather than in the cron route so it can be driven directly by
 * tests against a stand-in client, and so a future "run reminders now" admin
 * action can reuse it. Takes an explicit Supabase client for the same reason
 * queue.ts does — this file is inside features/**, where importing the
 * service client is blocked by the ESLint boundary, and the only caller today
 * holds a service-role one.
 */

type Client = SupabaseClient<Database>;

export type ReminderOrganization = { id: string; name: string; default_timezone: string };

export type ReminderRunSummary = {
  queued: number;
  duplicate: number;
  skippedNoPhone: number;
  skippedRenewed: number;
  skippedNoCredits: number;
  skippedOptedOut: number;
};

export const EMPTY_REMINDER_SUMMARY: ReminderRunSummary = {
  queued: 0,
  duplicate: 0,
  skippedNoPhone: 0,
  skippedRenewed: 0,
  skippedNoCredits: 0,
  skippedOptedOut: 0,
};

type ReminderSubscription = {
  id: string;
  member_id: string;
  group_id: string | null;
  end_date: string;
  /** Snapshotted at sale time (see CLAUDE.md's "plan_name_snapshot" note) —
   * used for the managed WABA's `membership_expiry_reminder` template's
   * `plan_name` variable. Never re-derived from plan_id, which can point at
   * a since-renamed or archived plan. */
  plan_name_snapshot: string;
};

/**
 * The rungs of the ladder, furthest-out first: `reminderDays` = 3 gives
 * [3, 2, 1] — "expires in 3 days", then 2, then the day before.
 *
 * The expiry day itself (offset 0) is NOT part of this ladder any more
 * (owner decision, 2026-10-09): it now gets its own "expired today"
 * template, `membership_expired_today`, sent by
 * enqueueExpiredRemindersForOrganization below alongside the day-after
 * `membership_expired` notice. Keeping a rung 0 here too would have sent
 * two messages on the expiry day. Negative offsets can never arise here.
 *
 * Offset 0 on whatsapp_messages needs MIGRATION 0092 (it relaxed the
 * reminder_offset_days CHECK constraint, which used to refuse 0 outright) —
 * now needed by the expiry-day message rather than by this ladder.
 *
 * Ordered high to low so that when a credit budget truncates the run it is
 * the least urgent messages that are dropped, not the expiry day's last
 * chance.
 */
export function reminderOffsets(reminderDays: number): number[] {
  const offsets: number[] = [];
  for (let d = Math.max(1, Math.trunc(reminderDays)); d >= 1; d -= 1) offsets.push(d);
  return offsets;
}

/**
 * How many more messages this gym can commit to right now: what the balance
 * can pay for, minus everything already queued or in flight (each of which
 * has a credit spoken for in all but name). Without subtracting the backlog,
 * a run and its own leftovers would both plan to spend the same credits.
 */
export async function resolveReminderBudget(supabase: Client, organizationId: string): Promise<number> {
  const [{ balance }, rate] = await Promise.all([
    getWhatsAppCreditSummary(supabase, organizationId),
    getWhatsAppCreditRate(supabase, "utility"),
  ]);
  if (rate <= 0 || balance < rate) return 0;

  const { count: pending } = await supabase
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .in("status", ["queued", "processing"]);

  return Math.floor(balance / rate) - (pending ?? 0);
}

export async function enqueueExpiryRemindersForOrganization(
  supabase: Client,
  org: ReminderOrganization,
  reminderDays: number,
  /** "Today", for tests that need to walk a membership down the ladder across
   * several simulated days. Production never passes it — the real cron always
   * takes the branch below, which is the only correct source. */
  todayOverride?: string,
): Promise<ReminderRunSummary> {
  // Resolved in the gym's own timezone, never the server's. An Asia/Kolkata
  // gym is 5.5 hours ahead of UTC, so a UTC "today" puts this cron on
  // yesterday's date for the first half of the Indian day — the same class of
  // bug P0.1 fixed across the rest of the app.
  const todayStr = todayOverride ?? todayIsoInTimeZone(org.default_timezone);

  const offsets = reminderOffsets(reminderDays);
  const dueDateByOffset = new Map(offsets.map((offset) => [offset, addDaysIso(todayStr, offset)] as const));
  const offsetByDueDate = new Map([...dueDateByOffset].map(([offset, date]) => [date, offset] as const));

  // Credits are checked BEFORE any member work, and the enqueue count is
  // capped at what the balance can actually pay for. Without the cap a gym
  // with 5 credits and 100 expiring members would create 95 rows that can
  // only ever be skipped — wasted writes, and a misleading queue.
  const budget = await resolveReminderBudget(supabase, org.id);
  if (budget <= 0) return { ...EMPTY_REMINDER_SUMMARY };

  const { data: subs, error: subsError } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, group_id, end_date, plan_name_snapshot")
    .eq("organization_id", org.id)
    .eq("status", "active")
    .is("deleted_at", null)
    .in("end_date", [...dueDateByOffset.values()]);
  if (subsError) throw new Error(subsError.message);

  const expiringSubs = (subs ?? []) as ReminderSubscription[];
  if (expiringSubs.length === 0) return { ...EMPTY_REMINDER_SUMMARY };

  // Drop anyone who has already renewed. Terms chain rather than overlap (see
  // resolveRenewalPlacement), so a booked renewal is a separate,
  // later-starting row — selecting by end_date alone cannot see it, and the
  // member would be chased to renew something they have already paid for.
  // This is what makes "renewal resets the lifecycle" true on the very next
  // run, not eventually: the old expiry date stops producing reminders the
  // moment a later term exists, and the renewed term earns its own ladder
  // when its own end date comes into range.
  // Group-scoped since 0067: a Zumba term starting later is not a renewal of
  // a Main Gym term.
  const renewedKeys = await findRenewedTermKeys(supabase, org.id, expiringSubs);
  const keyFor = (s: ReminderSubscription) => (s.group_id ? `${s.member_id}:${s.group_id}` : s.member_id);

  const eligibleSubs = expiringSubs.filter((s) => !renewedKeys.has(keyFor(s)));
  const skippedRenewed = expiringSubs.length - eligibleSubs.length;
  if (eligibleSubs.length === 0) return { ...EMPTY_REMINDER_SUMMARY, skippedRenewed };

  const memberIds = [...new Set(eligibleSubs.map((s) => s.member_id))];
  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, whatsapp_opt_out")
    .eq("status", "active")
    .in("id", memberIds)
    // A deleted/archived member is never messaged. Their subscription rows
    // survive deletion by design (P0.4), so this filter is what keeps them
    // out rather than the join above.
    .is("deleted_at", null);
  if (membersError) throw new Error(membersError.message);

  const membersById = new Map((members ?? []).map((m) => [m.id, m]));

  const summary: ReminderRunSummary = { ...EMPTY_REMINDER_SUMMARY, skippedRenewed };
  let remaining = budget;

  for (const sub of eligibleSubs) {
    const member = membersById.get(sub.member_id);
    if (!member?.phone_e164) {
      summary.skippedNoPhone += 1;
      continue;
    }
    if (member.whatsapp_opt_out) {
      summary.skippedOptedOut += 1;
      continue;
    }

    if (remaining <= 0) {
      summary.skippedNoCredits += 1;
      continue;
    }

    const offset = offsetByDueDate.get(sub.end_date);
    if (offset === undefined) continue; // unreachable: end_date came from this map

    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ") || "there";
    const formattedDate = formatIsoDateForDisplay(sub.end_date);
    const outcome = await enqueueWhatsAppReminder(supabase, {
      organizationId: org.id,
      memberId: sub.member_id,
      subscriptionId: sub.id,
      phoneNumberE164: member.phone_e164,
      reminderDueDate: sub.end_date,
      offsetDays: offset,
      // Positional — used verbatim if this org's sender resolves to its own
      // connected WABA (whatever it named its own "membership_expiry"-purposed
      // template).
      variables: [memberName, org.name, formattedDate],
      // Named — used if this org's sender resolves to MyFitDesk's managed
      // WABA, whose real, Meta-approved `membership_expiry_reminder`
      // template needs exactly these five (see meta-managed-templates.ts).
      // `contact_gym_name` is the same gym name as `gym_name` — this schema
      // has no separate "who to contact" identity from the gym itself.
      namedVariables: {
        name: memberName,
        plan_name: sub.plan_name_snapshot,
        gym_name: org.name,
        date: formattedDate,
        contact_gym_name: org.name,
      },
    });

    if (outcome === "queued") {
      summary.queued += 1;
      remaining -= 1;
    } else if (outcome === "duplicate") {
      // Already handled by an earlier run today, or by one running
      // concurrently — the unique index decided that, not a read here, so it
      // holds under any amount of overlap. Costs no credit and no budget.
      summary.duplicate += 1;
    } else {
      throw new Error(outcome.error);
    }
  }

  return summary;
}

/**
 * Discovery for the independent post-expiry message (migration 0073,
 * `whatsapp_integrations.expired_reminder_enabled`): one automatic
 * "membership expired" WhatsApp message per membership, exactly
 * `RECENTLY_EXPIRED_DAYS` after it lapsed — not a ladder, a single message,
 * matching what the Expiry Watch page (src/app/dashboard/expiry-watch)
 * itself shows as "recently expired".
 *
 * Deliberately its own function rather than a parameter on
 * `enqueueExpiryRemindersForOrganization`: that one's ladder walks a
 * *range* of due dates derived from `reminderDays`; this looks for exactly
 * one due date (today minus the fixed window) and a different template, and
 * keeping them separate is what lets each half of the master switch's two
 * sub-toggles (`expiry_reminder_enabled` vs `expired_reminder_enabled`) be
 * turned on independently without one's logic leaking into the other's.
 */
export async function enqueueExpiredRemindersForOrganization(
  supabase: Client,
  org: ReminderOrganization,
  /** Same test seam as the ladder's own `todayOverride` — production never
   * passes it. */
  todayOverride?: string,
): Promise<ReminderRunSummary> {
  const todayStr = todayOverride ?? todayIsoInTimeZone(org.default_timezone);
  // Two messages, one per expired state (owner decision, 2026-10-09):
  //   • end_date = today                    → offset 0   → "expired today"
  //   • end_date = today − RECENTLY_EXPIRED_DAYS → offset −1 → "has expired"
  const expiredOnDate = addDaysIso(todayStr, -RECENTLY_EXPIRED_DAYS);
  const offsetByEndDate = new Map<string, number>([
    [todayStr, 0],
    [expiredOnDate, -RECENTLY_EXPIRED_DAYS],
  ]);

  // Same reasoning as the ladder: check the budget before touching a single
  // member row, so a gym with no credits left costs nothing per run.
  const budget = await resolveReminderBudget(supabase, org.id);
  if (budget <= 0) return { ...EMPTY_REMINDER_SUMMARY };

  const { data: subs, error: subsError } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, group_id, end_date, plan_name_snapshot")
    .eq("organization_id", org.id)
    .eq("status", "active")
    .is("deleted_at", null)
    .in("end_date", [...offsetByEndDate.keys()]);
  if (subsError) throw new Error(subsError.message);

  const expiredSubs = (subs ?? []) as ReminderSubscription[];
  if (expiredSubs.length === 0) return { ...EMPTY_REMINDER_SUMMARY };

  // Same "already renewed" guard as the ladder, and for the same reason: a
  // member who renewed holds a later, chained term in the same group, so a
  // member never gets told their membership "expired" once they have
  // already paid for the next one.
  const renewedKeys = await findRenewedTermKeys(supabase, org.id, expiredSubs);
  const keyFor = (s: ReminderSubscription) => (s.group_id ? `${s.member_id}:${s.group_id}` : s.member_id);

  const eligibleSubs = expiredSubs.filter((s) => !renewedKeys.has(keyFor(s)));
  const skippedRenewed = expiredSubs.length - eligibleSubs.length;
  if (eligibleSubs.length === 0) return { ...EMPTY_REMINDER_SUMMARY, skippedRenewed };

  const memberIds = [...new Set(eligibleSubs.map((s) => s.member_id))];
  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, whatsapp_opt_out")
    .eq("status", "active")
    .in("id", memberIds)
    // A deleted/archived member is never messaged, same as the ladder.
    .is("deleted_at", null);
  if (membersError) throw new Error(membersError.message);

  const membersById = new Map((members ?? []).map((m) => [m.id, m]));

  const summary: ReminderRunSummary = { ...EMPTY_REMINDER_SUMMARY, skippedRenewed };
  let remaining = budget;

  for (const sub of eligibleSubs) {
    const member = membersById.get(sub.member_id);
    if (!member?.phone_e164) {
      summary.skippedNoPhone += 1;
      continue;
    }
    if (member.whatsapp_opt_out) {
      summary.skippedOptedOut += 1;
      continue;
    }

    if (remaining <= 0) {
      summary.skippedNoCredits += 1;
      continue;
    }

    const offset = offsetByEndDate.get(sub.end_date);
    if (offset === undefined) continue; // unreachable: end_date came from this map

    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ") || "there";
    const formattedDate = formatIsoDateForDisplay(sub.end_date);

    if (offset === 0) {
      // Expiry day: the "expired today" template. Its Meta variables are
      // name / memberhship_name (sic — misspelled in Meta, must match
      // exactly) / gym_name / contact_gym_name; it carries no date because
      // the message itself says "today".
      const todayOutcome = await enqueueWhatsAppReminder(supabase, {
        organizationId: org.id,
        memberId: sub.member_id,
        subscriptionId: sub.id,
        phoneNumberE164: member.phone_e164,
        reminderDueDate: sub.end_date,
        offsetDays: 0,
        templateKey: "membership_expired_today",
        variables: [memberName, org.name],
        namedVariables: {
          name: memberName,
          memberhship_name: sub.plan_name_snapshot,
          gym_name: org.name,
          contact_gym_name: org.name,
        },
      });
      if (todayOutcome === "queued") {
        summary.queued += 1;
        remaining -= 1;
      } else if (todayOutcome === "duplicate") {
        summary.duplicate += 1;
      } else {
        throw new Error(todayOutcome.error);
      }
      continue;
    }

    const outcome = await enqueueWhatsAppReminder(supabase, {
      organizationId: org.id,
      memberId: sub.member_id,
      subscriptionId: sub.id,
      phoneNumberE164: member.phone_e164,
      reminderDueDate: sub.end_date,
      offsetDays: offset,
      templateKey: "membership_expired",
      // Positional — used verbatim by a gym's own connected WABA (whatever
      // it named its own "membership expired"-purposed template).
      variables: [memberName, org.name, formattedDate],
      // Named — used if this org's sender resolves to MyFitDesk's managed
      // WABA. This call previously only supplied `variables` above, which is
      // exactly why every managed-sender expired-notice failed: the managed
      // template registry (meta-managed-templates.ts) speaks named
      // parameters, and resolveTemplatePayload refuses a named-format
      // mapping with no namedVariables at all rather than guess an order.
      // Same 5-variable shape as the before-expiry ladder's own call just
      // above, matching the "membership_expired_template" managed template
      // exactly as created in Meta — note its date variable is named `expired_on`, not
      // `date` (the before-expiry ladder's own template really does use
      // `date` — the two are independent templates and don't have to agree
      // on a variable's name, only this file has to know which is which).
      namedVariables: {
        name: memberName,
        plan_name: sub.plan_name_snapshot,
        gym_name: org.name,
        expired_on: formattedDate,
        contact_gym_name: org.name,
      },
    });

    if (outcome === "queued") {
      summary.queued += 1;
      remaining -= 1;
    } else if (outcome === "duplicate") {
      summary.duplicate += 1;
    } else {
      throw new Error(outcome.error);
    }
  }

  return summary;
}
