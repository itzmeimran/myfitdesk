import { Suspense } from "react";
import { Button } from "@/components/Button";
import { Rise } from "@/components/Rise";
import Link from "next/link";
import { getSessionContext, type SessionContext } from "@/core/auth/get-session-context";
import { listMembershipDues } from "@/features/payments/membership-dues";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import {
  getRevenueSummary,
  getOverviewMembershipSnapshot,
  getExpiringSoon,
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
import { getExpenseMonthSummary } from "@/features/expenses/queries";
import { listNotifications } from "@/features/notifications/queries";
import { getLeadsPipelineSnapshot, EMPTY_LEADS_PIPELINE } from "@/features/leads/queries";
import { LeadsPipelineCard } from "@/features/leads/components/LeadsPipelineCard";
import { WhatsAppCreditsCard } from "@/features/whatsapp/components/WhatsAppCreditsCard";
import { startOfMonthUtcIso } from "@/core/dates/timezone";
import { getWhatsAppMonthlyStats } from "@/features/whatsapp/queries";
import { getWhatsAppCreditRates } from "@/features/whatsapp/credits";
import { hasWhatsAppCredits, whatsappCreditReminder } from "@/features/whatsapp/overview-credits";
import { WhatsAppCreditReminder } from "@/features/whatsapp/components/WhatsAppCreditReminder";
import { todayIsoInTimeZone } from "@/core/membership/status";
import {
  CollectedCardSkeleton,
  OverviewSectionLoading,
  OverviewTilesSkeleton,
  RecentActivitySkeleton,
} from "@/features/dashboard/components/OverviewSkeleton";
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

type OverviewData = ReturnType<typeof startOverviewReads>;

function startOverviewReads(ctx: SessionContext, branchId: string, tz: string, showFinancials: boolean) {
  const client = createClient();
  const orgId = ctx.organization.id;
  const read = <T,>(label: string, load: (db: Awaited<typeof client>) => Promise<T>) =>
    client.then((db) => withTransientRetry(db, load, `dashboard: Overview ${label}`));

  // Start branch reads together and share the results within this render.
  const membership = read("membership", (db) =>
    getOverviewMembershipSnapshot(db, orgId, branchId, tz, ctx.branches.filter((branch) => branch.status === "active")),
  );
  const revenue = showFinancials
    ? read("revenue", (db) => getRevenueSummary(db, orgId, branchId, tz))
    : Promise.resolve(EMPTY_REVENUE);
  const alertData = read("alerts", (db) => getOverviewAlertData(db, orgId, branchId, tz, ctx.role));

  return {
    membership,
    alerts: Promise.all([alertData, revenue]),
    credits: alertData.then(async (data) => {
      const balance = {
        balance: data.whatsappCredits,
        purchasedTotal: data.whatsappPurchasedTotal,
        usedTotal: data.whatsappUsedTotal,
      };
      const timeZone = ctx.organization.default_timezone;
      const monthStart = startOfMonthUtcIso(timeZone);
      const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone }).format(new Date(monthStart));
      const [rates, stats] = showFinancials && hasWhatsAppCredits(balance)
        ? await Promise.all([
            read("credit rates", (db) => getWhatsAppCreditRates(db)),
            read("monthly WhatsApp sends", (db) => getWhatsAppMonthlyStats(db, orgId, monthStart)).catch(() => null),
          ])
        : [null, null];
      const sentThisMonth = stats && !stats.truncated ? stats.sent + stats.delivered + stats.read : null;
      return { balance, mode: data.whatsappMode, creditsPerMessage: rates?.utility ?? 1, monthLabel, sentThisMonth };
    }),
    attendance: ctx.role === "owner"
      ? read("attendance", (db) => getTodayAttendanceSummary(db, orgId, branchId, tz))
      : Promise.resolve(null),
    leads: canHandlePayments(ctx.role)
      ? read("leads", (db) => getLeadsPipelineSnapshot(db, orgId, branchId))
      : Promise.resolve(EMPTY_LEADS_PIPELINE),
    finance: showFinancials
      ? Promise.all([
          membership,
          revenue,
          read("expenses", (db) => {
            const monthStart = todayIsoInTimeZone(tz).slice(0, 8) + "01";
            return getExpenseMonthSummary(db, orgId, branchId, monthStart);
          }),
          read("dues", (db) => listMembershipDues(db, orgId, branchId, "owner")),
        ])
      : null,
    planUsage: showFinancials && ctx.preferences.showPlanUsageWidget
      ? Promise.all([membership, read("plan usage", (db) => getPlanUsage(db, ctx))])
      : null,
    expiring: Promise.all([membership, read("expiring", (db) => getExpiringSoon(db, orgId, branchId, tz))]),
    // Enrichment starts as soon as notifications arrive, even if another section is still loading.
    activity: Promise.all([
      membership,
      read("activity", async (db) => {
        const notifications = await listNotifications(db, orgId, ctx.userId, branchId, ACTIVITY_FETCH_LIMIT);
        return buildOverviewActivity(db, orgId, { role: ctx.role, userId: ctx.userId }, branchId, notifications, ACTIVITY_ROWS, tz);
      }),
    ]),
  };
}

async function MembershipTiles({ data, branchSuffix }: { data: OverviewData["membership"]; branchSuffix: string }) {
  const { stats, lapsed } = await data;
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
  );
}

async function MembershipDetails({ data, branchId, branchSuffix, showBranchStrip }: {
  data: OverviewData["membership"];
  branchId: string;
  branchSuffix: string;
  showBranchStrip: boolean;
}) {
  const { stats, branchStrip } = await data;
  if (stats.totalMembers === 0) {
    return (
      <div className="flex flex-col items-center gap-3 border-[1.5px] border-line px-6 py-14 text-center">
        <span className="font-display text-lg">No members yet</span>
        <p className="max-w-xs text-[13px] leading-relaxed text-mute">
          Add your first member to start tracking memberships, payments and renewals.
        </p>
        <Button variant="primary" icon={AddMemberIcon} href={`/dashboard/members${branchSuffix}`} className="mt-1">
          Add a member
        </Button>
      </div>
    );
  }
  if (!showBranchStrip) return null;
  return (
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
  );
}

async function AlertsSection({ data, role, branchSuffix }: {
  data: OverviewData["alerts"];
  role: SessionContext["role"];
  branchSuffix: string;
}) {
  const [alertData, revenue] = await data;
  return <OverviewAlerts alerts={buildOverviewAlerts(alertData, {
    role, branchSuffix, pendingPaymentsCount: revenue.pendingCount,
  })} />;
}

async function CreditsSection({ data, ctx, showFinancials }: {
  data: OverviewData["credits"];
  ctx: SessionContext;
  showFinancials: boolean;
}) {
  const { balance, mode, creditsPerMessage, monthLabel, sentThisMonth } = await data;
  return (
    <>
      <WhatsAppCreditReminder
        organizationId={ctx.organization.id}
        userId={ctx.userId}
        reminder={whatsappCreditReminder(balance, ctx.role)}
      />
      {showFinancials && hasWhatsAppCredits(balance) ? (
        <Rise delay={0.45}>
          <WhatsAppCreditsCard balance={balance.balance} monthLabel={monthLabel} sentThisMonth={sentThisMonth} creditsPerMessage={creditsPerMessage} mode={mode} href="/dashboard/whatsapp" />
        </Rise>
      ) : null}
    </>
  );
}

async function AttendanceSection({ data, branchSuffix }: { data: OverviewData["attendance"]; branchSuffix: string }) {
  const summary = await data;
  return summary ? <TodayAttendanceCard summary={summary} branchSuffix={branchSuffix} /> : null;
}

async function LeadsSection({ data, branchSuffix }: { data: OverviewData["leads"]; branchSuffix: string }) {
  const snapshot = await data;
  return snapshot.active > 0 ? <LeadsPipelineCard snapshot={snapshot} href={`/dashboard/leads${branchSuffix}`} /> : null;
}

async function FinanceSection({ data, branchSuffix, initialHidden }: {
  data: NonNullable<OverviewData["finance"]>;
  branchSuffix: string;
  initialHidden: boolean;
}) {
  const [{ stats }, revenue, expenses, membershipDues] = await data;
  if (stats.totalMembers === 0) return null;
  return (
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
      initialHidden={initialHidden}
      duesHref={`/dashboard/payments${branchSuffix}&dues=1`}
    />
  );
}

async function PlanUsageSection({ data }: { data: NonNullable<OverviewData["planUsage"]> }) {
  const [{ stats }, usage] = await data;
  if (!stats.totalMembers || !usage) return null;
  return <Rise delay={0.65}><PlanUsageCompact usage={usage} /></Rise>;
}

async function ExpiringSection({ data, branchSuffix }: { data: OverviewData["expiring"]; branchSuffix: string }) {
  const [{ stats }, expiringSoon] = await data;
  if (!stats.totalMembers || !expiringSoon.length) return null;
  return (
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
  );
}

async function ActivitySection({ data, branchSuffix }: { data: OverviewData["activity"]; branchSuffix: string }) {
  const [{ stats }, items] = await data;
  return stats.totalMembers ? <RecentActivity items={items} href={`/dashboard/notifications${branchSuffix}`} /> : null;
}

function OverviewSections({ ctx, branchId, tz, showFinancials, branchSuffix }: {
  ctx: SessionContext;
  branchId: string;
  tz: string;
  showFinancials: boolean;
  branchSuffix: string;
}) {
  const data = startOverviewReads(ctx, branchId, tz, showFinancials);
  return (
    <>
      <Suspense fallback={<OverviewSectionLoading label="Membership totals"><OverviewTilesSkeleton /></OverviewSectionLoading>}>
        <MembershipTiles data={data.membership} branchSuffix={branchSuffix} />
      </Suspense>
      <Suspense fallback={null}>
        <AlertsSection data={data.alerts} role={ctx.role} branchSuffix={branchSuffix} />
      </Suspense>
      <Suspense fallback={null}>
        <AttendanceSection data={data.attendance} branchSuffix={branchSuffix} />
      </Suspense>
      <Suspense fallback={null}>
        <LeadsSection data={data.leads} branchSuffix={branchSuffix} />
      </Suspense>
      <Suspense fallback={null}>
        <CreditsSection data={data.credits} ctx={ctx} showFinancials={showFinancials} />
      </Suspense>
      {data.finance && (
        <Suspense fallback={<OverviewSectionLoading label="Collections"><CollectedCardSkeleton /></OverviewSectionLoading>}>
          <FinanceSection data={data.finance} branchSuffix={branchSuffix} initialHidden={ctx.preferences.hideFinancialAmounts} />
        </Suspense>
      )}
      {data.planUsage && (
        <Suspense fallback={null}>
          <PlanUsageSection data={data.planUsage} />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <MembershipDetails data={data.membership} branchId={branchId} branchSuffix={branchSuffix} showBranchStrip={ctx.branches.length > 1} />
      </Suspense>
      <Suspense fallback={null}>
        <ExpiringSection data={data.expiring} branchSuffix={branchSuffix} />
      </Suspense>
      <Suspense fallback={<OverviewSectionLoading label="Recent activity"><RecentActivitySkeleton /></OverviewSectionLoading>}>
        <ActivitySection data={data.activity} branchSuffix={branchSuffix} />
      </Suspense>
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

      {/* A branch change resets every boundary so old branch results are never retained. */}
      <OverviewSections
        key={branchId}
        ctx={ctx}
        branchId={branchId}
        tz={tz}
        showFinancials={showFinancials}
        branchSuffix={branchSuffix}
      />
    </div>
  );
}
