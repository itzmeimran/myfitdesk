import { GymPageActivity } from "./gym-page-activity";
import { OwnerEmailReminder } from "./owner-email-reminder";
import { Suspense } from "react";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { countUnreadNotifications } from "@/features/notifications/queries";
import { BranchSwitchSheet } from "@/features/branches/components/BranchSwitchSheet";
import { NotificationsBell } from "@/features/notifications/components/NotificationsBell";
import { UnreadNotificationsProvider } from "@/features/notifications/components/UnreadNotificationsProvider";
import { AccountAvatar } from "@/components/AccountAvatar";
import { initialsFor } from "@/core/text/display-name";
import { ToastProvider } from "@/components/Toast";
import { NavigationPendingProvider } from "@/components/NavigationPending";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BillingBanner } from "@/features/billing/components/BillingBanner";
import { SubscriptionStatusPill } from "@/features/billing/components/SubscriptionStatusPill";
import { getReportCategoryBadges, ZERO_REPORT_BADGES } from "@/features/financial-reports/badges";
import { ReportBadgesProvider } from "@/features/financial-reports/components/ReportBadgesProvider";
import { DashboardChrome } from "./dashboard-chrome";
import { DashboardSidebar } from "./dashboard-sidebar";
import { BOTTOM_TABS } from "./nav-items";
import { OwnerActivityTracker } from "@/features/owner-notifications/components/OwnerActivityTracker";
import { AutoPayPriceBanner } from "@/features/billing/components/AutoPayPriceBanner";
import { K90NetworkNotice } from "@/features/smart-access/components/K90NetworkNotice";

// Mirrors DashboardChrome's fixed bottom bar exactly (minus active-tab
// highlighting, which needs the client-side pathname/searchParams hook).
// Without this, the Suspense fallback below reserved space only for the
// hamburger button — the bottom bar itself was absent until the client
// boundary resolved, so it popped into place after first paint instead of
// being fixed there from the start.
function BottomTabBarFallback() {
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t-[1.5px] border-ink bg-paper md:hidden">
      {BOTTOM_TABS.map((tab) => (
        <span
          key={tab.label}
          className="flex min-h-[62px] flex-col items-center justify-center gap-1.5 px-0.5 text-mute"
        >
          <tab.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
          <span className="text-[11px] font-bold leading-none">{tab.label}</span>
        </span>
      ))}
    </nav>
  );
}

// Mirrors DashboardSidebar's fixed width/border/position so the Suspense
// fallback doesn't cause a layout shift once the client boundary resolves.
function SidebarFallback() {
  return (
    <aside className="hidden md:fixed md:inset-y-0 md:left-0 md:z-10 md:block md:h-dvh md:w-16 md:flex-shrink-0 md:border-r-[1.5px] md:border-ink md:bg-ink lg:w-60" />
  );
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [ctx, supabase] = await Promise.all([getSessionContext(), createClient()]);
  // The per-branch counts that used to be computed here on every navigation
  // now load when the branch-switch sheet is actually opened
  // (getBranchSwitchStats), and the bell no longer re-fetches this number
  // client-side on top of it.
  //
  // Both calls below run inside the *layout*, which wraps every dashboard
  // page — and a layout's own throw escapes past `dashboard/error.tsx`
  // straight to the root `app/error.tsx` (Next's error.js does not wrap the
  // layout.js in its own segment). Before `withTransientRetry`, a plain
  // cold-start blip on either call took down whichever dashboard page
  // happened to be loading at the time, with no way back short of a
  // refresh — this is the root cause of the intermittent "Something went
  // wrong" / "Go to sign in" screen reported on Members, WhatsApp Credits,
  // and occasionally other pages: it was never those pages specifically,
  // it was this shared layout underneath all of them.
  // Only an owner ever sees the Financial Reports nav group (nav-items.ts:
  // roles: ["owner"]) — skip the round trip entirely for staff/trainer.
  //
  // Both are badges, not content. If one still fails after the retries (the
  // unread count has timed out on a database whose notification_reads policy
  // is slow), show no badge for this render rather than failing every
  // dashboard screen; the next navigation re-reads it.
  const [unreadNotifications, reportBadges, ownerEmail] = await Promise.all([
    withTransientRetry(
      supabase,
      (client) => countUnreadNotifications(client, ctx.organization.id),
      "dashboard/layout: countUnreadNotifications",
    ).catch((error: unknown) => {
      console.error("dashboard/layout: unread badge unavailable:", error);
      return 0;
    }),
    ctx.role === "owner"
      ? withTransientRetry(
          supabase,
          (client) => getReportCategoryBadges(client, ctx.organization.id),
          "dashboard/layout: getReportCategoryBadges",
        ).catch((error: unknown) => {
          console.error("dashboard/layout: report badges unavailable:", error);
          return ZERO_REPORT_BADGES;
        })
      : Promise.resolve(ZERO_REPORT_BADGES),
    ctx.role === "owner" ? supabase.rpc("owner_email_status", { p_org: ctx.organization.id }) : null,
  ]);

  return (
    <ToastProvider>
    <Suspense fallback={null}><GymPageActivity organizationId={ctx.organization.id} actor={ctx.userId} /></Suspense>
    {ownerEmail?.data && !ownerEmail.data.verified ? <OwnerEmailReminder email={ownerEmail.data.email} /> : null}
    {ctx.role === "owner" ? <OwnerActivityTracker organizationId={ctx.organization.id} /> : null}
    <UnreadNotificationsProvider
      organizationId={ctx.organization.id}
      userId={ctx.userId}
      role={ctx.role}
      initialCount={unreadNotifications}
    >
    <ReportBadgesProvider organizationId={ctx.organization.id} userId={ctx.userId} initialBadges={reportBadges}>
    {/* Wraps sidebar, header and page alike so a click in any of them —
        a report tab, a sidebar category, a pager — shares one pending
        state and one progress bar. See NavigationPending.tsx for why
        loading.tsx alone can't cover these navigations. */}
    <NavigationPendingProvider>
    <div className="flex h-dvh flex-col overflow-hidden md:flex-row">
      <Suspense fallback={<SidebarFallback />}>
        <DashboardSidebar
          organizationName={ctx.organization.name}
          organizationLogoUrl={ctx.organization.logo_url}
          email={ctx.email}
          profilePhotoRevision={ctx.profilePhotoRevision}
          firstName={ctx.firstName}
          lastName={ctx.lastName}
          role={ctx.role}
          unreadNotifications={unreadNotifications}
        />
      </Suspense>

      <div className="flex h-dvh min-w-0 flex-1 flex-col md:ml-16 lg:ml-60">
        <header className="flex flex-shrink-0 items-center gap-2.5 border-b-[1.5px] border-ink bg-paper px-3.5 py-2.5 md:gap-3 md:px-5 lg:px-6">
          <Suspense
            fallback={
              <>
                <span className="-ml-2 h-11 w-11 flex-shrink-0 md:hidden" />
                <BottomTabBarFallback />
              </>
            }
          >
            <DashboardChrome
              organizationName={ctx.organization.name}
              organizationLogoUrl={ctx.organization.logo_url}
              email={ctx.email}
              profilePhotoRevision={ctx.profilePhotoRevision}
              firstName={ctx.firstName}
              lastName={ctx.lastName}
              role={ctx.role}
              canRecordPayments={ctx.paymentPermissions.canRecord}
              unreadNotifications={unreadNotifications}
            />
          </Suspense>

          <Suspense
            fallback={
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[9.5px] font-bold uppercase tracking-[0.13em] text-mute">
                  {ctx.organization.name}
                </span>
                <span className="truncate text-[13px] font-bold tracking-[-0.01em]">
                  {ctx.currentBranch?.name ?? "No branches yet"}
                </span>
              </span>
            }
          >
            <BranchSwitchSheet
              organizationName={ctx.organization.name}
              organizationLogoUrl={ctx.organization.logo_url}
              branches={ctx.branches.filter((b) => b.status === "active")}
            />
          </Suspense>

          {/* Account-level subscription state, immediately before the bell.
              Owner-only, matching /dashboard/billing itself. Needs no
              Suspense boundary: unlike its neighbours it reads nothing from
              useSearchParams(), so it renders straight from ctx.billing,
              which this layout has already resolved. */}
          {ctx.role === "owner" ? (
            <SubscriptionStatusPill
              access={ctx.billing}
              timeZone={ctx.organization.default_timezone}
            />
          ) : null}

          <Suspense fallback={<span className="h-[34px] w-[34px] flex-shrink-0" />}>
            <NotificationsBell initialCount={unreadNotifications} />
          </Suspense>

          <span className="md:hidden"><AccountAvatar initials={initialsFor(ctx)} revision={ctx.profilePhotoRevision} size={34} /></span>
        </header>

        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-paper pb-20 md:pb-8">
          <K90NetworkNotice key={`${ctx.organization.id}:${ctx.role}`} organizationId={ctx.role === "owner" ? ctx.organization.id : null}>
          {ctx.role === "owner" ? <AutoPayPriceBanner renewalPrice={ctx.autoPayRenewalPrice} /> : null}
          {/* Outside the max-w wrapper so it spans the full canvas — a
              read-only gym should not have to notice a narrow strip. */}
          <BillingBanner
            access={ctx.billing}
            role={ctx.role}
            timeZone={ctx.organization.default_timezone}
          />
          <div className="mx-auto w-full md:max-w-4xl has-[[data-attendance-page]]:flex has-[[data-attendance-page]]:flex-1 has-[[data-attendance-page]]:flex-col md:has-[[data-attendance-page]]:max-w-none">{children}</div>
          </K90NetworkNotice>
        </main>
      </div>
    </div>
    </NavigationPendingProvider>
    </ReportBadgesProvider>
    </UnreadNotificationsProvider>
    </ToastProvider>
  );
}
