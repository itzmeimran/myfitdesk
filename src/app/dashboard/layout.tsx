import { Suspense } from "react";
import { getSessionContext } from "@/core/auth/get-session-context";
import { BranchSwitcher } from "@/features/branches/components/BranchSwitcher";
import { DashboardChrome } from "./dashboard-chrome";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getSessionContext();

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-3 border-b-[1.5px] border-ink bg-paper px-4 py-3">
        <Suspense fallback={<span className="h-11 w-11 flex-shrink-0" />}>
          <DashboardChrome organizationName={ctx.organization.name} email={ctx.email} role={ctx.role} />
        </Suspense>

        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center bg-ink text-[10.5px] font-bold text-hi">
          {ctx.organization.name.slice(0, 2).toUpperCase()}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[9.5px] font-bold uppercase tracking-[0.13em] text-mute">
            {ctx.organization.name}
          </span>
          <Suspense
            fallback={
              <span className="truncate text-[13px] font-bold tracking-[-0.01em]">
                {ctx.currentBranch?.name ?? "No branches yet"}
              </span>
            }
          >
            <BranchSwitcher branches={ctx.branches} />
          </Suspense>
        </div>
        <span className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center border-[1.5px] border-ink text-[11px] font-bold">
          {(ctx.email ?? "??").slice(0, 2).toUpperCase()}
        </span>
      </header>

      <main className="flex-1 bg-paper pb-20">{children}</main>
    </div>
  );
}
