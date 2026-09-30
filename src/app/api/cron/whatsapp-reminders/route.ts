import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingTableError, isMissingColumnError } from "@/core/db/missing-table";
import { drainWhatsAppQueue } from "@/features/whatsapp/queue";
import {
  enqueueExpiryRemindersForOrganization,
  enqueueExpiredRemindersForOrganization,
  EMPTY_REMINDER_SUMMARY,
  type ReminderRunSummary,
} from "@/features/whatsapp/expiry-reminders";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { recordReminderScanForOrganization, recordReminderCronRun, recordQueueDrain } from "@/features/whatsapp/observability";

/**
 * Automated WhatsApp membership-expiry reminders.
 *
 * The lifecycle, for a membership expiring on the 20th with the gym's
 * `expiry_reminder_days` at its default of 3:
 *
 *   17th  -> "expires in 3 days"      (offset 3)
 *   18th  -> "expires in 2 days"      (offset 2)
 *   19th  -> "expires tomorrow"       (offset 1)
 *   20th  -> the membership reads Expired; nothing is sent
 *   21st+ -> nothing, ever
 *
 * Each rung is a separate message with its own dedupe key, so the ladder is
 * three real reminders rather than the single one the pre-0069 key structure
 * permitted. `expiry_reminder_days` sets how tall the ladder is: 5 gives
 * offsets 5,4,3,2,1.
 *
 * Deliberately two phases, not one giant loop:
 *  1. Discovery — find eligible members and enqueue one whatsapp_messages row
 *     per reminder. No Meta API calls happen here at all.
 *  2. A bounded drain of the queue, immediately, so a small/medium backlog
 *     goes out the same run rather than waiting for a separate trigger.
 *     Capped by WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN so this endpoint's own
 *     running time stays bounded regardless of backlog size — anything left
 *     over stays 'queued' and is picked up by the next invocation of this
 *     route, or by /api/cron/whatsapp-queue.
 *
 * There is no catch-up window, and its absence is deliberate. A single
 * catch-up scan used to re-check the previous few days' due dates so a missed
 * run was not lost outright; with a ladder that is both unnecessary and
 * actively harmful — a missed 17th is already covered by the 18th's own rung,
 * whereas replaying it would deliver two reminders in one day to the same
 * member, which is exactly the spam the spec rules out. A run that misses the
 * whole window simply misses it; the membership still shows as expiring in
 * the app.
 *
 * Migration 0073 added a second, independent switch on the same row —
 * `expired_reminder_enabled` — for the opposite direction: one automatic
 * "membership expired" message per membership, RECENTLY_EXPIRED_DAYS after
 * it lapses (see enqueueExpiredRemindersForOrganization). A gym can run
 * either switch, both, or neither; each is discovered and enqueued
 * independently below, into the same queue this route already drains.
 *
 * Lives outside src/features/** for the same reason /api/cron/reminders does:
 * no signed-in user, so it needs the service client.
 */

const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_MAX_BATCHES_PER_RUN = 25;

type EligibleOrgRow = {
  organization_id: string;
  expiry_reminder_enabled: boolean;
  expiry_reminder_days: number;
  expired_reminder_enabled: boolean;
  organizations: { id: string; name: string; default_timezone: string } | null;
};

/** These routes walk a queue and call an external API per message, so the
 * default function timeout is the real bound on how much of a backlog one
 * invocation can clear. 300s is the Vercel maximum on paid plans and is
 * capped down automatically on plans that allow less, so it is safe to set
 * unconditionally. The queue is resumable either way: anything not reached
 * stays 'queued', and rows left mid-flight are recovered by
 * claim_whatsapp_queue_batch's stale-lock sweep (migration 0063).
 */
export const maxDuration = 300;

async function handleGET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET) {
    return NextResponse.json({ error: "Cron isn't configured on this deployment." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();

  // Most of the eligibility filter is one indexed query rather than "load
  // every gym, then check in application code": the master Auto
  // Notifications switch + at least one of the two reminder switches. A gym
  // failing either costs exactly nothing — no member query, no credit read,
  // no Meta call (spec section 3 and 12).
  //
  // Deliberately NOT also filtered to `status = 'connected'` here — a row
  // can belong to a gym that has never completed Embedded Signup but has
  // configured reminder settings anyway (updateWhatsAppReminderSettings
  // upserts, it no longer requires a connected integration), meaning to use
  // MyFitDesk's managed WhatsApp number. Whether THIS org can actually send
  // right now (own connected WABA, managed sender, or neither) is resolved
  // per-org below via resolveWhatsAppSender, the same resolver every send
  // path uses — so this query and the actual send path can never disagree
  // about who's eligible.
  const { data: orgs, error: orgsError } = await supabase
    .from("whatsapp_integrations")
    .select(
      "organization_id, expiry_reminder_enabled, expiry_reminder_days, expired_reminder_enabled, organizations(id, name, default_timezone)",
    )
    .eq("auto_notifications_enabled", true)
    .or("expiry_reminder_enabled.eq.true,expired_reminder_enabled.eq.true");

  if (orgsError) {
    if (isMissingColumnError(orgsError) || isMissingTableError(orgsError)) {
      return NextResponse.json({ skipped: "WhatsApp expiry reminders aren't set up on this deployment yet." });
    }
    return NextResponse.json({ error: orgsError.message }, { status: 500 });
  }

  const totals: ReminderRunSummary = { ...EMPTY_REMINDER_SUMMARY };
  const expiredTotals: ReminderRunSummary = { ...EMPTY_REMINDER_SUMMARY };
  const orgErrors: { organizationId: string; error: string }[] = [];

  const addInto = (target: ReminderRunSummary, result: ReminderRunSummary) => {
    target.queued += result.queued;
    target.duplicate += result.duplicate;
    target.skippedNoPhone += result.skippedNoPhone;
    target.skippedRenewed += result.skippedRenewed;
    target.skippedNoCredits += result.skippedNoCredits;
    target.skippedOptedOut += result.skippedOptedOut;
  };

  for (const row of (orgs ?? []) as unknown as EligibleOrgRow[]) {
    const org = row.organizations;
    if (!org) continue;
    const orgSummary: ReminderRunSummary = { ...EMPTY_REMINDER_SUMMARY };
    try {
      // No sender at all (never connected, and this deployment has no
      // managed sender configured either) — costs nothing beyond this one
      // check, no member/credit work.
      const sender = await resolveWhatsAppSender(supabase, org.id);
      if (sender.mode === "none") continue;

      if (row.expiry_reminder_enabled) {
        const result = await enqueueExpiryRemindersForOrganization(supabase, org, row.expiry_reminder_days);
        addInto(totals, result);
        addInto(orgSummary, result);
      }
      if (row.expired_reminder_enabled) {
        const result = await enqueueExpiredRemindersForOrganization(supabase, org);
        addInto(expiredTotals, result);
        addInto(orgSummary, result);
      }
    } catch (err) {
      // One gym's failure must not stop every other gym's reminders.
      orgErrors.push({ organizationId: org.id, error: err instanceof Error ? err.message : "Unknown error" });
    }
    // Best-effort — this org was genuinely considered this run whether or
    // not anything ended up queued, which is exactly what the Health
    // section's "last scan" needs to show, including a run that queued 0
    // because everyone eligible had already renewed.
    await recordReminderScanForOrganization(
      supabase,
      org.id,
      orgSummary.queued,
      orgSummary.duplicate +
        orgSummary.skippedNoPhone +
        orgSummary.skippedRenewed +
        orgSummary.skippedNoCredits +
        orgSummary.skippedOptedOut,
    );
  }

  await recordReminderCronRun(supabase, (orgs ?? []).length);

  const drain = await drainWhatsAppQueue(supabase, {
    batchSize: serverEnv.WHATSAPP_QUEUE_BATCH_SIZE ?? DEFAULT_BATCH_SIZE,
    maxBatches: serverEnv.WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN ?? DEFAULT_MAX_BATCHES_PER_RUN,
  });
  await recordQueueDrain(supabase, drain);

  return NextResponse.json(
    { expiring: totals, expired: expiredTotals, drain, organizations: (orgs ?? []).length, errors: orgErrors },
    { status: orgErrors.length > 0 ? 500 : 200 },
  );
}

export const GET = withApiMonitoring(handleGET);
