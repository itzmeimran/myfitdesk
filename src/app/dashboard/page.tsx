import { Suspense } from "react";
import { Button } from "@/components/Button";
import { Rise } from "@/components/Rise";
import Link from "next/link";
import { getSessionContext, type SessionContext } from "@/core/auth/get-session-context";
import { listMembershipDues } from "@/features/payments/membership-dues";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import {
  getOverviewStats,
  getRevenueSummary,
  getBranchStrip,
  getExpiringSoon,
  getLapsedSummary,
  getTodayAttendanceSummary,
  EMPTY_REVENUE,
} from "@/features/dashboard/queries";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { AddMemberIcon } from "@/core/ui/icons";
import { StatTile } from "@/features/dashboard/components/StatTile";
import { DashSectionHeader } from "@/features/dashboard/components/DashSectionHeader";
import { ExpiringMemberCard } from "@/features/dashboard/components/ExpiringMemberCard";
import type { DashTone } from "@/features/dashboard/components/tones";
import { CollectedCard } from "@/features/dashboard/components/CollectedCard";
import { OverviewAlerts } from "@/features/dashboard/components/OverviewAlerts";
import { RecentActivity } from "@/features/dashboard/components/RecentActivity";
import { buildOverviewAlerts, getOverviewAlertData } from "@/features/dashboard/alerts";
import { buildOverviewActivity } from "@/features/dashboard/activity";
import { getExpenseMonthSummary, EMPTY_EXPENSE_MONTH } from "@/features/expenses/queries";
import { listNotifications } from "@/features/notifications/queries";
import { getLeadsPipelineSnapshot, EMPTY_LEADS_PIPELINE } from "@/features/leads/queries";
import { LeadsPipelineCard } from "@/features/leads/components/LeadsPipelineCard";
import { WhatsAppCreditsCard } from "@/features/whatsapp/components/WhatsAppCreditsCard";
import { getWhatsAppCreditRates } from "@/features/whatsapp/credits";
import { hasWhatsAppCredits, whatsappCreditReminder } from "@/features/whatsapp/overview-credits";
import { WhatsAppCreditReminder } from "@/features/whatsapp/components/WhatsAppCreditReminder";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { OverviewBodySkeleton } from "@/features/dashboard/components/OverviewSkeleton";
import { displayName } from "@/core/text/display-name";
import { canSeeFinancialReports, canHandlePayments } from "@/core/auth/permissions";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";
import { AddPaymentGlobalSheet } from "@/features/payments/components/AddPaymentGlobalSheet";
import { PlanUsageCompact } from "@/features/billing/components/PlanUsageCompact";
import { getPlanUsage } from "@/features/billing/plan-usage";
import { TodayAttendanceCard } from "@/features/dashboard/components/TodayAttendanceCard";

/** How many activity rows Overview shows, and how many it fetches to fill
 * them once role-invisible ones are filtered out and narrowed to today (see
 * buildOverviewActivity) — raised from 15 now that day-filtering can drop
 * some of what's fetched, so a busy day still has headroom to fill 5 rows. */
const ACTIVITY_ROWS = 5;
const ACTIVITY_FETCH_LIMIT = 30;

function greetingForHour(timezone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: timezone }).format(
      new Date(),
    ),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/**
 * Everything below depends on the currently-selected branch's own data —
 * the tile counts, the collected card, the across-branches strip, the
 * expiring/lapsed lists. Split out as its own async component (rather than
 * fetched inline in `OverviewPage`) specifically so it can sit inside a
 * `<Suspense key={branchId}>` boundary: switching branches otherwise re-runs
 * this same route segment as a client-side transition, and React's default
 * behaviour for a transition is to keep an already-revealed Suspense
 * boundary showing its *stale* (previous branch's) content until the new
 * data resolves rather than showing the fallback — exactly the "Active/
 * Expired numbers don't update, with nothing telling you why" bug reported.
 * A `key` change forces React to treat it as a brand-new boundary with
 * nothing to preserve, so it shows the skeleton fallback immediately, then
 * streams in the new branch's real numbers once the query settles.
 */
async function OverviewStats({
  ctx,
  branchId,
  tz,
  showFinancials,
  branchSuffix,
}: {
  ctx: SessionContext;
  branchId: string;
  tz: string;
  showFinancials: boolean;
  branchSuffix: string;
}) {
  const supabase = await createClient();

  // Plan/subscription data is owner-only (same rule as revenue — see
  // showFinancials), further gated by this viewer's own personal
  // "show plan usage on Overview" preference (user_preferences, migration
  // 0057). The compact widget is the same getPlanUsage() the Subscription
  // page's detailed panel reads, so the two numbers can never disagree.
  const showPlanUsage = showFinancials && ctx.preferences.showPlanUsageWidget;

  // The month start for expenses is a plain date, not an instant —
  // `expenses.expense_date` is a `date` column — but it is still resolved in
  // the branch's own timezone so "this month" means the same thing as it
  // does for the collections figure it sits beside.
  const monthStartIso = todayIsoInTimeZone(tz).slice(0, 8) + "01";

  // Everything here is one parallel batch on purpose. The P1 pass took a
  // warm Overview render from ~944ms to ~438ms by removing *sequential*
  // round trips; adding this many awaits in series would hand all of that
  // back. Each new query also swallows its own errors (see each one's own
  // comment), so nothing added here can take the landing screen down.
  // Leads and inventory are both owner-or-staff (see alerts.ts's own
  // gating comment) — a trainer session issues neither.
  const canSeeLeads = canHandlePayments(ctx.role);

  const [stats, revenue, branchStrip, expiringSoon, lapsed, planUsage, alertData, expenses, activity, leadsPipeline, membershipDues, todayAttendance] =
    await withTransientRetry(
      supabase,
      (client) =>
        Promise.all([
          getOverviewStats(client, ctx.organization.id, branchId, tz),
          showFinancials
            ? getRevenueSummary(client, ctx.organization.id, branchId, tz)
            : Promise.resolve(EMPTY_REVENUE),
          getBranchStrip(
            client,
            ctx.organization.id,
            ctx.branches.filter((b) => b.status === "active"),
          ),
          getExpiringSoon(client, ctx.organization.id, branchId, tz),
          getLapsedSummary(client, ctx.organization.id, branchId, tz),
          showPlanUsage ? getPlanUsage(client, ctx) : Promise.resolve(null),
          getOverviewAlertData(client, ctx.organization.id, branchId, tz, ctx.role),
          // Expenses are owner-only (migration 0058), and the only thing on
          // this screen that reads them is the Collected card — itself
          // owner-only — so a staff or trainer session never issues this.
          showFinancials
            ? getExpenseMonthSummary(client, ctx.organization.id, branchId, monthStartIso)
            : Promise.resolve(EMPTY_EXPENSE_MONTH),
          // Over-fetched, then filtered by role and merged below: a trainer
          // must not be shown payment notifications (see visibility.ts), and
          // filtering to an exact five before that filter runs would leave
          // them with a short list rather than the five most recent things
          // they may actually see.
          listNotifications(client, ctx.organization.id, ctx.userId, branchId, ACTIVITY_FETCH_LIMIT),
          canSeeLeads
            ? getLeadsPipelineSnapshot(client, ctx.organization.id, branchId)
            : Promise.resolve(EMPTY_LEADS_PIPELINE),
          showFinancials
            ? listMembershipDues(client, ctx.organization.id, branchId, "owner")
            : Promise.resolve([]),
          ctx.role === "owner"
            ? getTodayAttendanceSummary(client, ctx.organization.id, branchId, tz)
            : Promise.resolve(null),
        ]),
      "dashboard: OverviewStats",
    );

  // Pure composition over counts already in hand — the pending-payments row
  // reuses the Collected card's own `revenue.pendingCount` rather than
  // re-querying it, which is why this happens here and not inside
  // getOverviewAlertData (that would have had to wait on revenue,
  // serialising two of the calls above).
  const alerts = buildOverviewAlerts(alertData, {
    role: ctx.role,
    branchSuffix,
    pendingPaymentsCount: revenue.pendingCount,
  });
  const whatsappCredits = {
    balance: alertData.whatsappCredits,
    purchasedTotal: alertData.whatsappPurchasedTotal,
    usedTotal: alertData.whatsappUsedTotal,
  };
  const creditReminder = whatsappCreditReminder(whatsappCredits, ctx.role);
  // The card counts messages, not credits: credits / what one message costs.
  const creditsPerMessage =
    showFinancials && hasWhatsAppCredits(whatsappCredits) ? (await getWhatsAppCreditRates(supabase)).utility : 1;

  // Runs after the batch above rather than inside it: which payments need
  // enriching (member/amount/method/status) is only known once `activity`
  // itself has come back — the same "resolve ids first, then look them up"
  // shape the Transactions page's own member/subscription lookups already
  // use.
  const recentActivity = await buildOverviewActivity(
    supabase,
    ctx.organization.id,
    { role: ctx.role, userId: ctx.userId },
    branchId,
    activity,
    ACTIVITY_ROWS,
    tz,
  );

  // Every tile is now a real link (section 5A) — Active/Total go to the
  // Members list, pre-filtered where a filter exists; Expiring/Expired
  // already went to Expiry Watch. `sub` is a small supporting line under the
  // number stating the tile's own timeframe (section 12: each metric states
  // its own period rather than a global filter that doesn't exist here).
  const tiles: Array<{
    label: string;
    value: number;
    href: string;
    tone: DashTone;
    sub: string;
    /** A zero here is good news, so it is drawn grey rather than in its alarm colour. */
    quietAtZero?: boolean;
    live?: boolean;
  }> = [
    {
      label: "Active memberships",
      value: stats.activeMembers,
      sub: `of ${stats.totalMembers} members`,
      tone: "ok",
      href: `/dashboard/members${branchSuffix}&status=Active`,
    },
    {
      label: "Total members",
      value: stats.totalMembers,
      sub: "All time",
      tone: "ink",
      href: `/dashboard/members${branchSuffix}`,
    },
    {
      // "Expiring in 7 days" wrapped awkwardly onto two lines at tile width;
      // "Expiring soon" is the heading, "Next 7 days" is the supporting
      // line underneath the number (section 5B).
      label: "Expiring soon",
      sub: "Next 7 days",
      value: stats.expiringIn7Days,
      tone: "caution",
      quietAtZero: true,
      live: stats.expiringIn7Days > 0,
      href: `/dashboard/expiry-watch${branchSuffix}`,
    },
    {
      // Scoped to the last 30 days (RECENTLY_EXPIRED_DISPLAY_DAYS), not
      // stats.expiredCount's all-time total — an ever-growing all-time
      // figure isn't actionable, and this matches what clicking through to
      // Expiry Watch's own "Recently expired" section now shows.
      label: "Expired",
      sub: "Last 30 days",
      value: lapsed.last30Days,
      tone: "alert",
      quietAtZero: true,
      href: `/dashboard/expiry-watch${branchSuffix}`,
    },
  ];
  return (
    <>
      <WhatsAppCreditReminder organizationId={ctx.organization.id} userId={ctx.userId} reminder={creditReminder} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-3.5">
        {tiles.map((t, i) => (
          <StatTile
            key={t.label}
            label={t.label}
            value={t.value}
            sub={t.sub}
            href={t.href}
            tone={t.tone}
            live={t.live}
            muted={t.quietAtZero && t.value === 0}
            step={i}
          />
        ))}
      </div>

      {/* Above the empty state on purpose: leads, stock and pending payments
          can all exist before the first member does (a gym typically works
          leads before it has anyone to show in these tiles), so gating this
          on `totalMembers > 0` would hide exactly the alerts a brand-new gym
          has. It renders nothing when there is nothing wrong. */}
      <OverviewAlerts alerts={alerts} />

      {todayAttendance ? (
        <TodayAttendanceCard summary={todayAttendance} branchSuffix={branchSuffix} />
      ) : null}

      {/* Same reasoning as the alerts strip above: a gym commonly works
          leads before it has a single member on the roster, so this is not
          gated on totalMembers either. Renders nothing when the pipeline is
          empty (nothing "in track" — a gym with everything converted/lost
          isn't shown an all-zero card). */}
      {leadsPipeline.active > 0 ? (
        <LeadsPipelineCard snapshot={leadsPipeline} href={`/dashboard/leads${branchSuffix}`} />
      ) : null}

      {/* Granted trial credits and prior usage qualify too. */}
      {showFinancials && hasWhatsAppCredits(whatsappCredits) ? (
        <Rise delay={0.45}>
          <WhatsAppCreditsCard
            balance={alertData.whatsappCredits}
            purchasedTotal={alertData.whatsappPurchasedTotal}
            usedTotal={alertData.whatsappUsedTotal}
            creditsPerMessage={creditsPerMessage}
            mode={alertData.whatsappMode}
            href="/dashboard/whatsapp"
          />
        </Rise>
      ) : null}

      {stats.totalMembers === 0 ? (
        <div className="flex flex-col items-center gap-3 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-lg">No members yet</span>
          <p className="max-w-xs text-[13px] leading-relaxed text-mute">
            Add your first member to start tracking memberships, payments and renewals.
          </p>
          <Button variant="primary" icon={AddMemberIcon} href={`/dashboard/members${branchSuffix}`} className="mt-1">
            Add a member
          </Button>
        </div>
      ) : (
        <>
          {showFinancials ? (
          <CollectedCard
            collectedMinor={revenue.collectedMinor}
            currency={revenue.currency}
            pendingMinor={revenue.pendingMinor}
            pendingCount={revenue.pendingCount}
            dueMinor={membershipDues.reduce((sum, row) => sum + row.dueMinor, 0)}
            dueCount={membershipDues.length}
            refundedMinor={revenue.refundedMinor}
            spentMinor={expenses.totalMinor}
            expenseCount={expenses.transactions}
            reportsHref={`/dashboard/reports${branchSuffix}`}
            initialHidden={ctx.preferences.hideFinancialAmounts}
            duesHref={`/dashboard/payments${branchSuffix}&dues=1`}
          />
          ) : null}

          {planUsage ? (
            <Rise delay={0.65}>
              <PlanUsageCompact usage={planUsage} />
            </Rise>
          ) : null}

          {ctx.branches.length > 1 ? (
            <div className="flex flex-col gap-3">
              <DashSectionHeader title="Across branches" actionLabel="Compare" actionHref="/dashboard/branches" />
              <div className="flex gap-2.5 overflow-x-auto pb-0.5">
                {branchStrip.map((b) => {
                  const active = b.id === branchId;
                  return (
                    <Link
                      key={b.id}
                      href={`/dashboard?branch=${b.id}`}
                      className={`flex w-[146px] flex-shrink-0 flex-col gap-1.5 border-[1.5px] p-3 text-left ${
                        active ? "border-ink bg-ink text-paper" : "border-line bg-transparent text-ink"
                      }`}
                    >
                      <span className="truncate text-[11.5px] font-bold">{b.name}</span>
                      <span className="font-display text-[19px] tracking-[-0.02em]">{b.active}</span>
                      <span className={`text-[10px] ${active ? "text-mute3" : "text-mute"}`}>
                        active · {b.expiring} expiring
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ) : null}

          {expiringSoon.length > 0 ? (
            <section className="flex flex-col gap-3">
              <DashSectionHeader
                title="Expiring this week"
                count={stats.expiringIn7Days}
                badgeTone="caution"
                actionLabel={`All ${stats.expiringIn7Days}`}
                actionHref={`/dashboard/expiry-watch${branchSuffix}`}
              />
              {expiringSoon.map((m, i) => (
                <ExpiringMemberCard key={m.subscriptionId} member={m} branchSuffix={branchSuffix} step={i} />
              ))}
            </section>
          ) : null}

          {/* Opening an activity marks its source notifications read for this
              viewer only. Landing on Overview leaves read state untouched. */}
          <RecentActivity items={recentActivity} href={`/dashboard/notifications${branchSuffix}`} />
        </>
      )}
    </>
  );
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
        <span className="font-display text-lg">No branch yet</span>
        <p className="max-w-sm text-[13px] leading-relaxed text-mute">
          This organization doesn&apos;t have a branch set up. Run the seed script or add one from
          Settings once that screen exists.
        </p>
      </div>
    );
  }

  const branchId = ctx.currentBranch.id;
  // Every count is resolved against the branch's own timezone, not UTC —
  // see todayIsoInTimeZone.
  const tz = ctx.currentBranch.timezone ?? ctx.organization.default_timezone;
  // P0.2: revenue is owner-only. Staff and trainers never issue the query
  // at all, so there is nothing for a tampered client to read back.
  const showFinancials = canSeeFinancialReports(ctx.role);
  const branchSuffix = `?branch=${branchId}`;
  const timezone = ctx.currentBranch.timezone;
  const greeting = `${greetingForHour(timezone)}, ${displayName(ctx)}.`;
  const today = new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: timezone,
  });

  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8">
      {/* Active/Expiring/Expired and the branch strip are membership counts,
          not payment totals — a sale/renewal from another session (front
          desk on a different device) is exactly as concurrent as a payment,
          so it gets the same live-refresh treatment rather than waiting for
          the next navigation. Both bound onto one channel — see
          useRealtimeInvalidation's own comment on why that's load-bearing,
          not just tidiness. */}
      <RealtimeRefresher
        subscriptions={[
          { table: "payments", filter: `branch_id=eq.${branchId}` },
          { table: "member_subscriptions", filter: `branch_id=eq.${branchId}` },
          { table: "whatsapp_credit_balances", filter: `organization_id=eq.${ctx.organization.id}` },
          ...(ctx.role === "owner"
            ? [{ table: "member_attendance_events", filter: `recorded_branch_id=eq.${branchId}` }]
            : []),
        ]}
      />
      <div className="db-in flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-accent">{today}</p>
          <h1 className="text-pretty font-display text-[26px] leading-[1.05] tracking-[-0.02em] md:text-4xl">
            {greeting}
          </h1>
        </div>
        {/* AddPaymentGlobalSheet gates itself on role now (trainer-roles
            audit #3) — this used to be the one call site that remembered
            to check first; kept here as the prop it now always needs, not
            as a second copy of the check. The actions sit on their own line
            under the greeting, right-aligned at every width. */}
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          {/* Trainers cannot write members (members_insert RLS), so no CTA. */}
          {ctx.role !== "trainer" ? (
            <Button variant="secondary" icon={AddMemberIcon} href={`/dashboard/members/new${branchSuffix}`}>
              Add new member
            </Button>
          ) : null}
          <AddPaymentGlobalSheet
            canRecord={ctx.paymentPermissions.canRecord}
            label="New Payment"
            variant="primary"
          />
        </div>
      </div>

      <Suspense key={branchId} fallback={<OverviewBodySkeleton />}>
        <OverviewStats
          ctx={ctx}
          branchId={branchId}
          tz={tz}
          showFinancials={showFinancials}
          branchSuffix={branchSuffix}
        />
      </Suspense>
    </div>
  );
}
