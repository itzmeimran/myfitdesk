import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingTableError } from "@/core/db/missing-table";
import { getTransporter, isEmailConfigured } from "@/features/email/transporter";
import { describeEmailError } from "@/features/email/errors";
import { membershipRenewalReminderEmail, membershipExpiredEmail, gymContactInfoFromOrg } from "@/features/email/templates";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { addDaysIso, todayIsoDate } from "@/core/membership/status";

const RENEWAL_LEAD_DAYS = 3;

type ReminderSubscription = {
  id: string;
  member_id: string;
  organization_id: string;
  plan_name_snapshot: string;
  end_date: string;
};

/**
 * The scheduled job CLAUDE.md's own "Not built yet" list has flagged since
 * the first pass: notification_preferences and the renewal/expired email
 * templates existed, but nothing ever ran on a schedule to use them.
 * Wired up here as a Vercel Cron target (see vercel.json) rather than a
 * new always-on process — this app has no other background worker, and
 * Vercel Cron just hits this URL on a schedule with the shared secret
 * below.
 *
 * Lives outside src/features/** for the same reason the WhatsApp/payment
 * webhooks do: it runs with no signed-in user (Vercel calls it directly,
 * not a member of any org), so it needs the service client — one of the
 * few carve-outs eslint.config.mjs allows. Every write below is scoped to
 * organizations this route itself resolves from notification_preferences,
 * never to anything a request parameter could influence.
 *
 * Sends two of the five previously-unwired templates (CLAUDE.md "Not built
 * yet" #3): a renewal-reminder email RENEWAL_LEAD_DAYS before a
 * membership's end_date, and an expired-membership notice the day after it
 * lapses. Both are gated on the one notification_preferences.
 * renewal_reminders_enabled toggle Settings already collects — there's no
 * separate "expired" toggle, and an expiry notice reads as part of the
 * same "renew this membership" family rather than a distinct concept.
 * payment_reminders_enabled is intentionally not wired here — this schema
 * has no due-date/installment concept to trigger a payment reminder from
 * (see the codebase review that flagged this), so building one would mean
 * inventing a trigger point rather than using a real one.
 *
 * No dedupe column exists (member_subscriptions has no
 * "last_renewal_reminder_sent_at"), so correctness relies on this running
 * exactly once per calendar day and matching an *exact* day offset
 * (today+3 / yesterday) rather than a range — a subscription's end_date
 * only equals "today+3" on one calendar day, so one run/day sends each
 * reminder exactly once as long as the cron doesn't fire twice the same
 * day or skip a day outright. Acceptable for a courtesy reminder; not
 * worth a new column for yet.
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

  const { data: prefs, error: prefsError } = await supabase
    .from("notification_preferences")
    .select("organization_id")
    .eq("renewal_reminders_enabled", true);

  if (prefsError) {
    if (isMissingTableError(prefsError)) {
      return NextResponse.json({ skipped: "notification_preferences table isn't present on this deployment yet." });
    }
    return NextResponse.json({ error: prefsError.message }, { status: 500 });
  }

  const enabledOrgIds = [...new Set((prefs ?? []).map((p) => p.organization_id))];
  if (enabledOrgIds.length === 0) {
    return NextResponse.json({ sent: 0, failed: 0, note: "No organization has renewal reminders enabled." });
  }

  const { data: orgs, error: orgsError } = await supabase
    .from("organizations")
    .select(
      "id, name, grace_period_days, address_line, city, state, postal_code, contact_phone, contact_email, opens_at, closes_at",
    )
    .in("id", enabledOrgIds);
  if (orgsError) {
    return NextResponse.json({ error: orgsError.message }, { status: 500 });
  }
  const gymNameByOrg = new Map((orgs ?? []).map((o) => [o.id, o.name]));
  const gymInfoByOrg = new Map((orgs ?? []).map((o) => [o.id, gymContactInfoFromOrg(o)]));

  const todayStr = todayIsoDate();
  const renewalDate = addDaysIso(todayStr, RENEWAL_LEAD_DAYS);

  const subscriptionColumns = "id, member_id, organization_id, plan_name_snapshot, end_date";
  const renewalRes = await supabase
    .from("member_subscriptions")
    .select(subscriptionColumns)
    .in("organization_id", enabledOrgIds)
    .eq("status", "active")
    .is("deleted_at", null)
    .eq("end_date", renewalDate);

  if (renewalRes.error) return NextResponse.json({ error: renewalRes.error.message }, { status: 500 });

  // Queried per org (not batched with one shared expiredDate) because
  // organizations.grace_period_days shifts when a lapsed term actually
  // counts as "expired" — sending the expired-notice email during a gym's
  // own grace period would contradict deriveMembershipStatus, which still
  // shows that member as "Expiring" (not "Expired") until grace elapses.
  const expiredResults = await Promise.all(
    (orgs ?? []).map((o) =>
      supabase
        .from("member_subscriptions")
        .select(subscriptionColumns)
        .eq("organization_id", o.id)
        .eq("status", "active")
        .is("deleted_at", null)
        .eq("end_date", addDaysIso(todayStr, -1 - o.grace_period_days)),
    ),
  );
  for (const r of expiredResults) {
    if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 });
  }
  const expiredRes = { data: expiredResults.flatMap((r) => r.data ?? []) };

  const renewalSubs = renewalRes.data ?? [];
  const expiredSubs = expiredRes.data ?? [];
  const memberIds = [...new Set([...renewalSubs, ...expiredSubs].map((s) => s.member_id))];

  const membersById = new Map<string, { email: string | null; first_name: string; last_name: string | null }>();
  if (memberIds.length > 0) {
    const { data: members, error: membersError } = await supabase
      .from("members")
      .select("id, email, first_name, last_name")
      .in("id", memberIds)
      .is("deleted_at", null);
    if (membersError) return NextResponse.json({ error: membersError.message }, { status: 500 });
    for (const m of members ?? []) membersById.set(m.id, m);
  }

  const transporter = getTransporter();
  let sent = 0;
  let failed = 0;

  async function sendOne(sub: ReminderSubscription, kind: "membership_renewal_reminder" | "membership_expired") {
    const member = membersById.get(sub.member_id);
    if (!member?.email) return; // email is optional on members — silently skip, same as every other email trigger in this app

    const gymName = gymNameByOrg.get(sub.organization_id) ?? "your gym";
    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ");
    const expiryDate = formatIsoDateForDisplay(sub.end_date);
    const { subject, html, text } =
      kind === "membership_renewal_reminder"
        ? membershipRenewalReminderEmail({
            memberName,
            gymName,
            membershipName: sub.plan_name_snapshot,
            expiryDate,
            gymInfo: gymInfoByOrg.get(sub.organization_id),
          })
        : membershipExpiredEmail({
            memberName,
            gymName,
            membershipName: sub.plan_name_snapshot,
            expiryDate,
            gymInfo: gymInfoByOrg.get(sub.organization_id),
          });

    try {
      const info = await transporter.sendMail({
        from: `${serverEnv.EMAIL_FROM_NAME ?? "MyFitDesk"} <${serverEnv.EMAIL_FROM ?? "no-reply@myfitdesk.app"}>`,
        to: member.email,
        subject,
        html,
        text,
      });
      await supabase.from("email_log").insert({
        organization_id: sub.organization_id,
        member_id: sub.member_id,
        recipient: member.email,
        email_type: kind,
        subject,
        status: "sent",
        provider_message_id: typeof info.messageId === "string" ? info.messageId : null,
      });
      sent += 1;
    } catch (err) {
      await supabase.from("email_log").insert({
        organization_id: sub.organization_id,
        member_id: sub.member_id,
        recipient: member.email,
        email_type: kind,
        subject,
        status: "failed",
        error_message: describeEmailError(err),
      });
      failed += 1;
    }
  }

  for (const sub of renewalSubs) await sendOne(sub, "membership_renewal_reminder");
  for (const sub of expiredSubs) await sendOne(sub, "membership_expired");

  return NextResponse.json({ sent, failed, renewalCandidates: renewalSubs.length, expiredCandidates: expiredSubs.length });
}
