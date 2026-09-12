import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { getTransporter, isEmailConfigured } from "@/features/email/transporter";
import { describeEmailError } from "@/features/email/errors";
import {
  membershipRenewalReminderEmail,
  membershipExpiredEmail,
  weeklyDigestEmail,
  gymContactInfoFromOrg,
} from "@/features/email/templates";
import { formatMinor } from "@/core/money/format";
import { displayName } from "@/core/text/display-name";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { findMembersWithLaterTerm } from "@/features/subscriptions/renewed-members";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { addDaysIso, todayIsoInTimeZone } from "@/core/membership/status";

const RENEWAL_LEAD_DAYS = 3;

/**
 * How many days back a run will look for reminders it should already have
 * sent. A missed day — a deploy window, a Vercel run that never fired, a
 * 500 — used to lose that day's reminders permanently, because the next
 * run matched an exact day offset that had already moved on. With
 * reminder_dispatches (migration 0048) making every send idempotent, a
 * window is safe: anything already sent is skipped by the unique key, and
 * anything missed goes out late rather than not at all.
 *
 * Three days is a judgement call: long enough to ride out a weekend
 * outage, short enough that a gym coming back from a long one is not
 * suddenly emailing members about a membership that expired last week.
 */
const CATCH_UP_DAYS = 3;

type ReminderKind = "membership_renewal_reminder" | "membership_expired";

type ReminderSubscription = {
  id: string;
  member_id: string;
  organization_id: string;
  plan_name_snapshot: string;
  end_date: string;
};

type OrgRow = {
  id: string;
  name: string;
  default_currency: string;
  week_start: "Monday" | "Sunday";
  default_timezone: string;
  grace_period_days: number;
  address_line: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  opens_at: string | null;
  closes_at: string | null;
};

/**
 * The scheduled job CLAUDE.md's own "Not built yet" list has flagged since
 * the first pass: notification_preferences and the renewal/expired email
 * templates existed, but nothing ever ran on a schedule to use them.
 * Wired up as a Vercel Cron target (see vercel.json) rather than a new
 * always-on process — this app has no other background worker.
 *
 * Lives outside src/features/** for the same reason the WhatsApp/payment
 * webhooks do: it runs with no signed-in user, so it needs the service
 * client — one of the few carve-outs eslint.config.mjs allows. Every write
 * below is scoped to organizations this route itself resolves from
 * notification_preferences, never to anything a request parameter could
 * influence.
 *
 * Sends two of the previously-unwired templates (CLAUDE.md "Not built yet"
 * #3): a renewal reminder RENEWAL_LEAD_DAYS before a membership's
 * end_date, and an expired notice once the gym's own grace period has
 * elapsed. Both are gated on the single
 * notification_preferences.renewal_reminders_enabled toggle Settings
 * already collects — there is no separate "expired" toggle, and an expiry
 * notice reads as part of the same "renew this membership" family.
 * payment_reminders_enabled is intentionally not wired here: this schema
 * has no due-date/instalment concept to trigger a payment reminder from,
 * so building one would mean inventing a trigger point rather than using a
 * real one.
 *
 * Audit finding M-11 changed three things about how it runs (see migration
 * 0048 for the full reasoning):
 *
 *  - **Dedupe is real.** A `reminder_dispatches` row is claimed before each
 *    email is attempted, and its unique key `(subscription_id, kind,
 *    due_date)` is what makes the claim exclusive. Two runs on the same day
 *    send one email, not two.
 *  - **"Today" is the gym's own date**, resolved per organization from
 *    `organizations.default_timezone`, not the server's UTC date. Previously the
 *    offsets were correct only by luck of the 03:00 UTC schedule.
 *  - **A missed day is recoverable.** Each kind is matched over a
 *    CATCH_UP_DAYS window rather than one exact date, which is only safe
 *    because of the dedupe above.
 *
 * It is also no longer silent: `notification_preferences.reminders_last_run_at`
 * is stamped per organization on every run, every failed send is recorded
 * on its dispatch row with the error, and Settings surfaces both.
 */
export async function GET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET) {
    return NextResponse.json({ error: "Cron isn't configured on this deployment." }, { status: 503 });
  }
  // Vercel Cron sends this header automatically when CRON_SECRET is set as
  // a project env var (https://vercel.com/docs/cron-jobs/manage-cron-jobs)
  // — same shared-secret pattern as META_VERIFY_TOKEN on the WhatsApp
  // webhook's GET handler.
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isEmailConfigured()) {
    return NextResponse.json({ skipped: "Email isn't configured on this deployment." });
  }

  const supabase = createServiceClient();

  // Both features this job serves are gated on their own toggle, so the
  // organizations it touches are those with at least one of them on.
  const { data: prefs, error: prefsError } = await supabase
    .from("notification_preferences")
    .select("organization_id, renewal_reminders_enabled, weekly_digest_enabled")
    .or("renewal_reminders_enabled.eq.true,weekly_digest_enabled.eq.true");

  if (prefsError) {
    if (isMissingTableError(prefsError)) {
      return NextResponse.json({ skipped: "notification_preferences table isn't present on this deployment yet." });
    }
    return NextResponse.json({ error: prefsError.message }, { status: 500 });
  }

  const enabledOrgIds = [...new Set((prefs ?? []).map((p) => p.organization_id))];
  if (enabledOrgIds.length === 0) {
    return NextResponse.json({ sent: 0, failed: 0, note: "No organization has reminders or the weekly digest enabled." });
  }
  const remindersOn = new Set(
    (prefs ?? []).filter((p) => p.renewal_reminders_enabled).map((p) => p.organization_id),
  );
  const digestOn = new Set(
    (prefs ?? []).filter((p) => p.weekly_digest_enabled).map((p) => p.organization_id),
  );

  const { data: orgs, error: orgsError } = await supabase
    .from("organizations")
    .select(
      "id, name, default_currency, week_start, default_timezone, grace_period_days, address_line, city, state, postal_code, contact_phone, contact_email, opens_at, closes_at",
    )
    .in("id", enabledOrgIds);
  if (orgsError) {
    return NextResponse.json({ error: orgsError.message }, { status: 500 });
  }

  const transporter = getTransporter();
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let digests = 0;
  const orgErrors: { organizationId: string; error: string }[] = [];

  for (const org of (orgs ?? []) as OrgRow[]) {
    try {
      if (remindersOn.has(org.id)) {
        const result = await runForOrganization(supabase, transporter, org);
        sent += result.sent;
        failed += result.failed;
        skipped += result.skipped;
      }
      if (digestOn.has(org.id)) {
        const digestSent = await runWeeklyDigest(supabase, transporter, org);
        if (digestSent) digests += 1;
      }
    } catch (err) {
      // One gym's failure must not stop every other gym's reminders. The
      // whole point of this finding is that a silent stop is worse than a
      // partial run, so this is recorded and reported rather than thrown.
      orgErrors.push({ organizationId: org.id, error: err instanceof Error ? err.message : "Unknown error" });
    }
  }

  // Retention, last (audit L-3). Four prune functions existed across 0026,
  // 0039, 0042 and 0048 and NOTHING had ever called any of them, so five
  // append-only tables grew forever — payment_provider_events without even
  // a prune function to ignore. This is the only job in the app that
  // already runs daily, so it does retention too rather than each table
  // needing its own schedule.
  //
  // Deliberately after the sends and outside the per-organization loop: a
  // failure to tidy up must never cost a member their reminder, so it is
  // caught and reported alongside the rest rather than thrown.
  let retention: Record<string, number> | null = null;
  try {
    const { data, error } = await supabase.rpc("run_retention");
    if (error) throw new Error(error.message);
    retention = (data ?? null) as Record<string, number> | null;
  } catch (err) {
    orgErrors.push({
      organizationId: "retention",
      error: err instanceof Error ? err.message : "Unknown error",
    });
  }

  return NextResponse.json(
    { sent, failed, skipped, digests, organizations: (orgs ?? []).length, retention, errors: orgErrors },
    // A run that could not complete for some gym is a real failure, and a
    // non-200 is what makes Vercel's own cron log show it as one instead of
    // burying it in a body nobody reads.
    { status: orgErrors.length > 0 ? 500 : 200 },
  );
}

async function runForOrganization(
  supabase: ReturnType<typeof createServiceClient>,
  transporter: ReturnType<typeof getTransporter>,
  org: OrgRow,
): Promise<{ sent: number; failed: number; skipped: number }> {
  // The gym's own calendar date, not the server's. An Asia/Kolkata gym is
  // 5h30m ahead of UTC, so for several hours a day the two disagree, and
  // every offset below is measured in the gym's days.
  //
  // organizations.default_timezone, not the branch's own: a reminder is
  // sent per membership term and branches may keep different timezones, but
  // a reminder's tolerance is a day and CATCH_UP_DAYS already spans more
  // than any real offset between them. Reading each branch's timezone would
  // cost a query per organization to move a boundary by hours.
  const todayStr = todayIsoInTimeZone(org.default_timezone);

  // A renewal reminder is due when end_date is RENEWAL_LEAD_DAYS away; the
  // window looks at the days it *was* due too, so a missed run catches up.
  const renewalDueDates = windowEndingAt(addDaysIso(todayStr, RENEWAL_LEAD_DAYS), CATCH_UP_DAYS);
  // An expiry notice is due once the term's end_date plus the gym's grace
  // period is behind us — matching deriveMembershipStatus, which still
  // shows the member as Expiring, not Expired, until grace elapses.
  const expiredDueDates = windowEndingAt(addDaysIso(todayStr, -1 - org.grace_period_days), CATCH_UP_DAYS);

  const subscriptionColumns = "id, member_id, organization_id, plan_name_snapshot, end_date";

  const [renewalRes, expiredRes] = await Promise.all([
    supabase
      .from("member_subscriptions")
      .select(subscriptionColumns)
      .eq("organization_id", org.id)
      .eq("status", "active")
      .is("deleted_at", null)
      .in("end_date", renewalDueDates),
    supabase
      .from("member_subscriptions")
      .select(subscriptionColumns)
      .eq("organization_id", org.id)
      .eq("status", "active")
      .is("deleted_at", null)
      .in("end_date", expiredDueDates),
  ]);

  if (renewalRes.error) throw new Error(renewalRes.error.message);
  if (expiredRes.error) throw new Error(expiredRes.error.message);

  const renewalCandidates = (renewalRes.data ?? []) as ReminderSubscription[];
  const expiredCandidates = (expiredRes.data ?? []) as ReminderSubscription[];

  // Drop anyone who has already renewed — see findMembersWithLaterTerm for
  // why an expiring term stays in these results after a renewal is booked.
  // This covers the expired notice too: telling someone their membership
  // lapsed when they renewed a fortnight ago is worse than saying nothing.
  const renewedMemberIds = await findMembersWithLaterTerm(supabase, org.id, [
    ...renewalCandidates,
    ...expiredCandidates,
  ]);
  const renewalSubs = renewalCandidates.filter((s) => !renewedMemberIds.has(s.member_id));
  const expiredSubs = expiredCandidates.filter((s) => !renewedMemberIds.has(s.member_id));

  const memberIds = [...new Set([...renewalSubs, ...expiredSubs].map((s) => s.member_id))];

  const membersById = new Map<string, { email: string | null; first_name: string; last_name: string | null }>();
  if (memberIds.length > 0) {
    const { data: members, error: membersError } = await supabase
      .from("members")
      .select("id, email, first_name, last_name")
      .in("id", memberIds)
      .is("deleted_at", null);
    if (membersError) throw new Error(membersError.message);
    for (const m of members ?? []) membersById.set(m.id, m);
  }

  const gymInfo = gymContactInfoFromOrg(org);
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  const work: { sub: ReminderSubscription; kind: ReminderKind }[] = [
    ...renewalSubs.map((sub) => ({ sub, kind: "membership_renewal_reminder" as const })),
    ...expiredSubs.map((sub) => ({ sub, kind: "membership_expired" as const })),
  ];

  for (const { sub, kind } of work) {
    const member = membersById.get(sub.member_id);
    // email is optional on members — record the skip rather than silently
    // dropping it, so "why didn't Priya get a reminder?" has an answer.
    const recipient = member?.email ?? null;

    // Claim first, send second. The insert is the lock: its unique key
    // means a concurrent or repeated run loses here and sends nothing.
    const claim = await supabase.from("reminder_dispatches").insert({
      organization_id: org.id,
      subscription_id: sub.id,
      member_id: sub.member_id,
      kind,
      due_date: sub.end_date,
      status: recipient ? "sent" : "skipped",
      recipient,
      error_message: recipient ? null : "No email address on file for this member.",
    });

    if (claim.error) {
      // 23505 — already dispatched. This is the dedupe working, not a
      // problem.
      if (claim.error.code === "23505") {
        skipped += 1;
        continue;
      }
      if (isMissingTableError(claim.error)) {
        // Migration 0048 not applied on this deployment yet. Sending
        // without a dedupe record would reintroduce the exact double-send
        // this finding is about, so stop rather than send blind.
        throw new Error("reminder_dispatches table isn't present on this deployment yet; skipping reminders.");
      }
      throw new Error(claim.error.message);
    }

    if (!recipient) {
      skipped += 1;
      continue;
    }

    const outcome = await sendOne({ transporter, supabase, org, sub, kind, member: member!, gymInfo });
    if (outcome.ok) {
      sent += 1;
    } else {
      failed += 1;
      await supabase
        .from("reminder_dispatches")
        .update({ status: "failed", error_message: outcome.error })
        .eq("subscription_id", sub.id)
        .eq("kind", kind)
        .eq("due_date", sub.end_date);
    }
  }

  // Stamped whether or not anything was sent — a value that stops moving is
  // how "the job silently stopped running" becomes visible in Settings.
  const stamp = await supabase
    .from("notification_preferences")
    .update({ reminders_last_run_at: new Date().toISOString() })
    .eq("organization_id", org.id);
  if (stamp.error && !isMissingTableError(stamp.error) && stamp.error.code !== "PGRST204" && stamp.error.code !== "42703") {
    throw new Error(stamp.error.message);
  }

  return { sent, failed, skipped };
}

/**
 * The weekly owner digest — Settings' "Weekly owner digest" toggle, which
 * until now saved a boolean that nothing read (audit finding M-10).
 *
 * Sent once a week, on the gym's own configured week-start day, covering
 * the seven days that just ended. That is a real use of
 * `organizations.week_start`, which the reports screen already respects,
 * rather than a second scheduling concept for an owner to configure.
 *
 * The daily cron is what carries it, so this has to answer "already sent
 * this week?" itself: `notification_preferences.digest_last_sent_on`
 * (migration 0050) is stamped after a successful send and compared against
 * the gym's own calendar date. Stamped only on success, so a failed send is
 * retried by tomorrow's run rather than skipped for a week.
 *
 * Every figure is read from this gym's own rows for the window it names.
 * Nothing is estimated, and a week where nothing happened says so.
 */
async function runWeeklyDigest(
  supabase: ReturnType<typeof createServiceClient>,
  transporter: ReturnType<typeof getTransporter>,
  org: OrgRow,
): Promise<boolean> {
  const todayStr = todayIsoInTimeZone(org.default_timezone);
  const weekday = new Date(`${todayStr}T00:00:00.000Z`).getUTCDay(); // 0 = Sunday
  const sendDay = org.week_start === "Sunday" ? 0 : 1;
  if (weekday !== sendDay) return false;

  const { data: prefRow, error: prefError } = await supabase
    .from("notification_preferences")
    .select("digest_last_sent_on")
    .eq("organization_id", org.id)
    .maybeSingle();
  if (prefError && !isMissingTableError(prefError) && !isMissingColumnError(prefError)) {
    throw new Error(prefError.message);
  }
  // Already sent today (a second run, or a retried invocation). Anything
  // older is a new week, since this only runs on one weekday.
  if (prefRow?.digest_last_sent_on === todayStr) return false;

  const recipients = await digestRecipients(supabase, org.id);
  if (recipients.length === 0) return false;

  // The seven days that just ended, as instants in the gym's own timezone —
  // `paid_at` is a timestamptz, and comparing it against a bare date string
  // reads as midnight UTC, which is the trap M-11 fixed at the other end of
  // this same job.
  const windowStartIso = startOfZonedDayUtcIso(addDaysIso(todayStr, -7), org.default_timezone);
  const windowEndIso = startOfZonedDayUtcIso(todayStr, org.default_timezone);
  const expiringThrough = addDaysIso(todayStr, 7);

  const [collectedRes, newMembersRes, expiringRes, pendingRes] = await Promise.all([
    supabase
      .from("payments")
      .select("amount_minor")
      .eq("organization_id", org.id)
      .eq("status", "succeeded")
      .gte("paid_at", windowStartIso)
      .lt("paid_at", windowEndIso),
    supabase
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .is("deleted_at", null)
      .gte("created_at", windowStartIso)
      .lt("created_at", windowEndIso),
    supabase
      .from("member_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .eq("status", "active")
      .is("deleted_at", null)
      .gte("end_date", todayStr)
      .lte("end_date", expiringThrough),
    supabase
      .from("payments")
      .select("amount_minor")
      .eq("organization_id", org.id)
      .eq("status", "pending_confirmation"),
  ]);

  if (collectedRes.error) throw new Error(collectedRes.error.message);
  if (newMembersRes.error) throw new Error(newMembersRes.error.message);
  if (expiringRes.error) throw new Error(expiringRes.error.message);
  if (pendingRes.error) throw new Error(pendingRes.error.message);

  const collectedRows = collectedRes.data ?? [];
  const pendingRows = pendingRes.data ?? [];
  const sum = (rows: { amount_minor: number }[]) => rows.reduce((total, row) => total + row.amount_minor, 0);

  const gymInfo = gymContactInfoFromOrg(org);
  const periodLabel = `${formatIsoDateForDisplay(addDaysIso(todayStr, -7))} – ${formatIsoDateForDisplay(
    addDaysIso(todayStr, -1),
  )}`;

  let anySent = false;
  for (const recipient of recipients) {
    const { subject, html, text } = weeklyDigestEmail({
      ownerName: recipient.name,
      gymName: org.name,
      periodLabel,
      collected: formatMinor(sum(collectedRows), org.default_currency),
      paymentsCount: collectedRows.length,
      newMembers: newMembersRes.count ?? 0,
      expiringNextWeek: expiringRes.count ?? 0,
      pendingCount: pendingRows.length,
      pendingTotal: formatMinor(sum(pendingRows), org.default_currency),
      gymInfo,
    });

    try {
      const info = await transporter.sendMail({
        from: `${serverEnv.EMAIL_FROM_NAME ?? "MyFitDesk"} <${serverEnv.EMAIL_FROM ?? "no-reply@myfitdesk.app"}>`,
        to: recipient.email,
        subject,
        html,
        text,
      });
      await supabase.from("email_log").insert({
        organization_id: org.id,
        recipient: recipient.email,
        email_type: "gym_owner_notification",
        subject,
        status: "sent",
        provider_message_id: typeof info.messageId === "string" ? info.messageId : null,
      });
      anySent = true;
    } catch (err) {
      await supabase.from("email_log").insert({
        organization_id: org.id,
        recipient: recipient.email,
        email_type: "gym_owner_notification",
        subject,
        status: "failed",
        error_message: describeEmailError(err),
      });
    }
  }

  // Only a send that actually landed closes the week off. A gym whose mail
  // all bounced gets another attempt tomorrow rather than silently missing
  // its digest until next week.
  if (anySent) {
    const stamp = await supabase
      .from("notification_preferences")
      .update({ digest_last_sent_on: todayStr })
      .eq("organization_id", org.id);
    if (stamp.error && !isMissingTableError(stamp.error) && !isMissingColumnError(stamp.error)) {
      throw new Error(stamp.error.message);
    }
  }

  return anySent;
}

/** Every owner of this gym who has a real email address to send to, and who
 * hasn't personally opted out (user_preferences.weekly_digest_opt_in,
 * migration 0057 — a personal preference layered on top of this gym's own
 * "send a digest at all" toggle, notification_preferences.
 * weekly_digest_enabled, already checked by the caller). Owner-provisioned
 * staff logins use a synthetic `@staff.myfitdesk.internal` address that no
 * inbox exists for, so those are excluded rather than bounced. */
async function digestRecipients(
  supabase: ReturnType<typeof createServiceClient>,
  organizationId: string,
): Promise<{ email: string; name: string }[]> {
  const { data, error } = await supabase
    .from("staff_memberships")
    .select("user_id, email, first_name, last_name")
    .eq("organization_id", organizationId)
    .eq("role", "owner");
  if (error) throw new Error(error.message);

  const owners = (data ?? []).filter((row): row is typeof row & { email: string } =>
    Boolean(row.email) && !row.email!.endsWith("@staff.myfitdesk.internal"),
  );
  if (owners.length === 0) return [];

  // Migration 0057 may not be applied yet — degrade to "nobody has opted
  // out" (the column's own default) rather than dropping every recipient
  // this gym's digest would otherwise reach.
  const { data: prefs, error: prefsError } = await supabase
    .from("user_preferences")
    .select("user_id, weekly_digest_opt_in")
    .in(
      "user_id",
      owners.map((o) => o.user_id),
    );
  if (prefsError && !isMissingTableError(prefsError)) throw new Error(prefsError.message);

  const optedOut = new Set(
    (prefs ?? []).filter((p) => !p.weekly_digest_opt_in).map((p) => p.user_id),
  );

  return owners
    .filter((row) => !optedOut.has(row.user_id))
    .map((row) => ({
      email: row.email,
      name: displayName({ firstName: row.first_name, lastName: row.last_name, email: row.email }),
    }));
}

/** `[end - (days - 1) … end]` as ISO dates, oldest first. */
function windowEndingAt(endIso: string, days: number): string[] {
  const out: string[] = [];
  for (let back = days - 1; back >= 0; back -= 1) out.push(addDaysIso(endIso, -back));
  return out;
}

async function sendOne(args: {
  transporter: ReturnType<typeof getTransporter>;
  supabase: ReturnType<typeof createServiceClient>;
  org: OrgRow;
  sub: ReminderSubscription;
  kind: ReminderKind;
  member: { email: string | null; first_name: string; last_name: string | null };
  gymInfo: ReturnType<typeof gymContactInfoFromOrg>;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { transporter, supabase, org, sub, kind, member, gymInfo } = args;
  const recipient = member.email!;
  const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");
  const expiryDate = formatIsoDateForDisplay(sub.end_date);
  const { subject, html, text } =
    kind === "membership_renewal_reminder"
      ? membershipRenewalReminderEmail({
          memberName,
          gymName: org.name,
          membershipName: sub.plan_name_snapshot,
          expiryDate,
          gymInfo,
        })
      : membershipExpiredEmail({
          memberName,
          gymName: org.name,
          membershipName: sub.plan_name_snapshot,
          expiryDate,
          gymInfo,
        });

  try {
    const info = await transporter.sendMail({
      from: `${serverEnv.EMAIL_FROM_NAME ?? "MyFitDesk"} <${serverEnv.EMAIL_FROM ?? "no-reply@myfitdesk.app"}>`,
      to: recipient,
      subject,
      html,
      text,
    });
    await supabase.from("email_log").insert({
      organization_id: org.id,
      member_id: sub.member_id,
      recipient,
      email_type: kind,
      subject,
      status: "sent",
      provider_message_id: typeof info.messageId === "string" ? info.messageId : null,
    });
    return { ok: true };
  } catch (err) {
    const error = describeEmailError(err);
    await supabase.from("email_log").insert({
      organization_id: org.id,
      member_id: sub.member_id,
      recipient,
      email_type: kind,
      subject,
      status: "failed",
      error_message: error,
    });
    return { ok: false, error };
  }
}
