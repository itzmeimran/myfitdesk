import { Suspense } from "react";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getBranchStrip } from "@/features/dashboard/queries";
import { BranchSwitchSheet } from "@/features/branches/components/BranchSwitchSheet";
import { DashboardChrome } from "./dashboard-chrome";
import { BOTTOM_TABS } from "./nav-items";

// Mirrors DashboardChrome's fixed bottom bar exactly (minus active-tab
// highlighting, which needs the client-side pathname/searchParams hook).
// Without this, the Suspense fallback below reserved space only for the
// hamburger button — the bottom bar itself was absent until the client
// boundary resolved, so it popped into place after first paint instead of
// being fixed there from the start.
function BottomTabBarFallback() {
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t-[1.5px] border-ink bg-paper">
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

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getSessionContext();
  const supabase = await createClient();
  const branchStrip = await getBranchStrip(supabase, ctx.organization.id, ctx.branches);
  const stats = new Map(branchStrip.map((b) => [b.id, { active: b.active, expiring: b.expiring }]));

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-3 border-b-[1.5px] border-ink bg-paper px-4 py-3">
        <Suspense
          fallback={
            <>
              <span className="-ml-2 h-11 w-11 flex-shrink-0" />
              <BottomTabBarFallback />
            </>
          }
        >
          <DashboardChrome organizationName={ctx.organization.name} email={ctx.email} role={ctx.role} />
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
          <BranchSwitchSheet organizationName={ctx.organization.name} branches={ctx.branches} stats={stats} />
        </Suspense>

        <span className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center border-[1.5px] border-ink text-[11px] font-bold">
          {(ctx.email ?? "??").slice(0, 2).toUpperCase()}
        </span>
      </header>

      <main className="flex-1 bg-paper pb-20">{children}</main>
    </div>
  );
}
