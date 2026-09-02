import { Suspense } from "react";
import { getSessionContext } from "@/core/auth/get-session-context";
import { signOut } from "@/features/auth/actions";
import { BranchSwitcher } from "@/features/branches/components/BranchSwitcher";
import { DashboardNav } from "./dashboard-nav";
import { NAV_ITEMS } from "./nav-items";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getSessionContext();

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-3 border-b-[1.5px] border-ink bg-paper px-4 py-3">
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
        <span className="flex-shrink-0 text-[11px] text-mute">{ctx.email}</span>
        <form action={signOut}>
          <button
            type="submit"
            className="flex-shrink-0 border-[1.5px] border-ink px-3 py-2 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.98]"
          >
            Sign out
          </button>
        </form>
      </header>

      <Suspense
        fallback={
          <nav className="flex border-b border-line bg-paper px-4">
            {NAV_ITEMS.map((item) => (
              <span
                key={item.href}
                className="border-b-2 border-transparent px-3 py-3 text-[11.5px] font-bold uppercase tracking-[0.08em] text-mute"
              >
                {item.label}
              </span>
            ))}
          </nav>
        }
      >
        <DashboardNav />
      </Suspense>

      <main className="flex-1 bg-paper">{children}</main>
    </div>
  );
}
