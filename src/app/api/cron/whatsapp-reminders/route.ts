import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingTableError, isMissingColumnError } from "@/core/db/missing-table";
import { enqueueWhatsAppReminder, drainWhatsAppQueue } from "@/features/whatsapp/queue";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { addDaysIso, todayIsoInTimeZone } from "@/core/membership/status";

/**
 * Automated WhatsApp membership-expiry reminders (spec section 6) — a
 * per-org configurable "remind N days before expiry" toggle
 * (whatsapp_integrations.expiry_reminder_enabled/expiry_reminder_days,
 * migration 0061), on the exact same schedule/auth/error-handling shape as
 * the existing email reminders cron (src/app/api/cron/reminders) and
 * bulk-reminders' own eligibility source (deriveMembershipStatus family).
 *
 * Deliberately two phases, not one giant loop:
 *  1. Discovery — find eligible members and enqueue one whatsapp_messages
 *     row per reminder (spec section 5's "cron -> find eligible -> create
 *     pending queue records"). No Meta API calls happen here.
 *  2. A bounded drain of the queue, immediately, so a small/medium backlog
 *     goes out the same run rather than waiting for a separate trigger.
 *     Capped by WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN so this endpoint's own
 *     running time stays bounded regardless of backlog size — anything left
 *     over stays 'queued' and is picked up by the next invocation of this
 *     route, or by /api/cron/whatsapp-queue (see that route for why it
 *     exists as a separate, more-frequently-triggerable endpoint).
 *
 * Lives outside src/features/** for the same reason /api/cron/reminders
 * does: no signed-in user, so it needs the service client.
 */

const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_MAX_BATCHES_PER_RUN = 25;

// Same reasoning as CATCH_UP_DAYS in /api/cron/reminders: a missed run (a
// deploy, an outage) must not permanently lose that day's reminders. Safe
// specifically because whatsapp_messages_reminder_dedupe_uq makes every
// enqueue attempt idempotent — a date already queued or sent is skipped,
// never duplicated.
const CATCH_UP_DAYS = 3;

type EligibleOrgRow = {
  organization_id: string;
  expiry_reminder_days: number;
  organizations: { id: string; name: string; default_timezone: string } | null;
};

type ReminderSubscription = {
  id: string;
  member_id: string;
  plan_name_snapshot: string;
  end_date: string;
};

export async function GET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET) {
    return NextResponse.json({ error: "Cron isn't configured on this deployment." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();

  const { data: orgs, error: orgsError } = await supabase
    .from("whatsapp_integrations")
    .select("organization_id, expiry_reminder_days, organizations(id, name, default_timezone)")
    .eq("status", "connected")
    .eq("expiry_reminder_enabled", true);

  if (orgsError) {
    if (isMissingColumnError(orgsError) || isMissingTableError(orgsError)) {
      return NextResponse.json({ skipped: "WhatsApp expiry reminders aren't set up on this deployment yet." });
    }
    return NextResponse.json({ error: orgsError.message }, { status: 500 });
  }

  let queued = 0;
  let duplicate = 0;
  let skippedNoPhone = 0;
  const orgErrors: { organizationId: string; error: string }[] = [];

  for (const row of (orgs ?? []) as unknown as EligibleOrgRow[]) {
    const org = row.organizations;
    if (!org) continue;
    try {
      const result = await enqueueForOrganization(supabase, org, row.expiry_reminder_days);
      queued += result.queued;
      duplicate += result.duplicate;
      skippedNoPhone += result.skippedNoPhone;
    } catch (err) {
      // One gym's failure must not stop every other gym's reminders.
      orgErrors.push({ organizationId: org.id, error: err instanceof Error ? err.message : "Unknown error" });
    }
  }

  const drain = await drainWhatsAppQueue(supabase, {
    batchSize: serverEnv.WHATSAPP_QUEUE_BATCH_SIZE ?? DEFAULT_BATCH_SIZE,
    maxBatches: serverEnv.WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN ?? DEFAULT_MAX_BATCHES_PER_RUN,
  });

  return NextResponse.json(
    { queued, duplicate, skippedNoPhone, drain, organizations: (orgs ?? []).length, errors: orgErrors },
    { status: orgErrors.length > 0 ? 500 : 200 },
  );
}

async function enqueueForOrganization(
  supabase: ReturnType<typeof createServiceClient>,
  org: { id: string; name: string; default_timezone: string },
  reminderDays: number,
): Promise<{ queued: number; duplicate: number; skippedNoPhone: number }> {
  const todayStr = todayIsoInTimeZone(org.default_timezone);
  const dueDates = windowEndingAt(addDaysIso(todayStr, reminderDays), CATCH_UP_DAYS);

  const { data: subs, error: subsError } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, plan_name_snapshot, end_date")
    .eq("organization_id", org.id)
    .eq("status", "active")
    .is("deleted_at", null)
    .in("end_date", dueDates);
  if (subsError) throw new Error(subsError.message);

  const eligibleSubs = (subs ?? []) as ReminderSubscription[];
  if (eligibleSubs.length === 0) return { queued: 0, duplicate: 0, skippedNoPhone: 0 };

  const memberIds = [...new Set(eligibleSubs.map((s) => s.member_id))];
  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164")
    .in("id", memberIds)
    .is("deleted_at", null);
  if (membersError) throw new Error(membersError.message);

  const membersById = new Map((members ?? []).map((m) => [m.id, m]));

  let queued = 0;
  let duplicate = 0;
  let skippedNoPhone = 0;

  for (const sub of eligibleSubs) {
    const member = membersById.get(sub.member_id);
    if (!member?.phone_e164) {
      skippedNoPhone += 1;
      continue;
    }

    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");
    const outcome = await enqueueWhatsAppReminder(supabase, {
      organizationId: org.id,
      memberId: sub.member_id,
      phoneNumberE164: member.phone_e164,
      reminderDueDate: sub.end_date,
      variables: [memberName, org.name, formatIsoDateForDisplay(sub.end_date)],
    });

    if (outcome === "queued") queued += 1;
    else if (outcome === "duplicate") duplicate += 1;
    else throw new Error(outcome.error);
  }

  return { queued, duplicate, skippedNoPhone };
}

/** `[end - (days - 1) … end]` as ISO dates, oldest first — same shape as
 * /api/cron/reminders' own windowEndingAt. */
function windowEndingAt(endIso: string, days: number): string[] {
  const out: string[] = [];
  for (let back = days - 1; back >= 0; back -= 1) out.push(addDaysIso(endIso, -back));
  return out;
}
