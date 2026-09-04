import { Suspense } from "react";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getBranchStrip } from "@/features/dashboard/queries";
import { countUnreadNotifications } from "@/features/notifications/queries";
import { BranchSwitchSheet } from "@/features/branches/components/BranchSwitchSheet";
import { NotificationsBell } from "@/features/notifications/components/NotificationsBell";
import { initialsFor } from "@/core/text/display-name";
import { ToastProvider } from "@/components/Toast";
import { DashboardChrome } from "./dashboard-chrome";
import { DashboardSidebar } from "./dashboard-sidebar";
import { BOTTOM_TABS } from "./nav-items";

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
          className="flex min-h-[60px] flex-col items-center justify-center gap-1 text-mute"
        >
          <span className="text-sm leading-none">{tab.glyph}</span>
          <span className="text-[9.5px] font-bold">{tab.label}</span>
        </span>
      ))}
    </nav>
  );
}

// Mirrors DashboardSidebar's fixed width/border/position so the Suspense
// fallback doesn't cause a layout shift once the client boundary resolves.
function SidebarFallback() {
  return (
    <aside className="hidden md:fixed md:inset-y-0 md:left-0 md:z-10 md:block md:h-dvh md:w-60 md:flex-shrink-0 md:border-r-[1.5px] md:border-ink md:bg-ink" />
  );
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getSessionContext();
  const supabase = await createClient();
  const [branchStrip, unreadNotifications] = await Promise.all([
    getBranchStrip(supabase, ctx.organization.id, ctx.branches.filter((b) => b.status === "active")),
    countUnreadNotifications(supabase, ctx.organization.id),
  ]);
  const stats = new Map(branchStrip.map((b) => [b.id, { active: b.active, expiring: b.expiring }]));

  return (
    <ToastProvider>
    <div className="flex h-dvh flex-col overflow-hidden md:flex-row">
      <Suspense fallback={<SidebarFallback />}>
        <DashboardSidebar
          organizationName={ctx.organization.name}
          email={ctx.email}
          firstName={ctx.firstName}
          lastName={ctx.lastName}
          role={ctx.role}
          unreadNotifications={unreadNotifications}
        />
      </Suspense>

      <div className="flex h-dvh flex-1 flex-col md:min-w-0 md:ml-60">
        <header className="flex flex-shrink-0 items-center gap-3 border-b-[1.5px] border-ink bg-paper px-4 py-3 md:px-6">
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
              email={ctx.email}
              firstName={ctx.firstName}
              lastName={ctx.lastName}
              role={ctx.role}
              unreadNotifications={unreadNotifications}
            />
          </Suspense>

          <Suspense
            fallback={
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.13em] text-mute">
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
              branches={ctx.branches.filter((b) => b.status === "active")}
              stats={stats}
            />
          </Suspense>

          <Suspense fallback={<span className="h-[34px] w-[34px] flex-shrink-0" />}>
            <NotificationsBell />
          </Suspense>

          <span className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center border-[1.5px] border-ink text-[11px] font-bold md:hidden">
            {initialsFor(ctx)}
          </span>
        </header>

        <main className="flex-1 overflow-y-auto bg-paper pb-20 md:pb-8">
          <div className="mx-auto w-full md:max-w-4xl">{children}</div>
        </main>
      </div>
    </div>
    </ToastProvider>
  );
}
