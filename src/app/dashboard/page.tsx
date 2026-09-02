import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getOverviewStats } from "@/features/dashboard/queries";
import { resolveBranchParam } from "@/core/navigation/branch-param";

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const supabase = await createClient();
  const stats = await getOverviewStats(supabase, ctx.organization.id, ctx.currentBranch?.id ?? null);

  const tiles = [
    { label: "Active memberships", value: stats.activeMembers },
    { label: "Total members", value: stats.totalMembers },
    { label: "Expiring in 7 days", value: stats.expiringIn7Days, tone: "text-accent" },
    { label: "Expired", value: stats.expiredCount, tone: "text-accent" },
  ];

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

  return (
    <div className="flex flex-col gap-6 px-4 py-5">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-2xl tracking-[-0.025em]">
          {ctx.currentBranch.name}
        </h1>
        <p className="text-xs text-mute">
          {new Date().toLocaleDateString("en-GB", {
            weekday: "long",
            day: "numeric",
            month: "long",
          })}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        {tiles.map((t) => (
          <div key={t.label} className="flex min-h-[100px] flex-col gap-1.5 border-[1.5px] border-line p-3.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.13em] leading-snug text-mute">
              {t.label}
            </span>
            <span className={`font-display text-[27px] leading-none tracking-[-0.02em] ${t.tone ?? ""}`}>
              {t.value}
            </span>
          </div>
        ))}
      </div>

      {stats.totalMembers === 0 ? (
        <div className="flex flex-col items-center gap-3 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-lg">No members yet</span>
          <p className="max-w-xs text-[13px] leading-relaxed text-mute">
            Add your first member to start tracking memberships, payments and renewals.
          </p>
          <Link
            href={ctx.currentBranch ? `/dashboard/members?branch=${ctx.currentBranch.id}` : "/dashboard/members"}
            className="mt-1 border-[1.5px] border-ink bg-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98]"
          >
            Add a member
          </Link>
        </div>
      ) : null}
    </div>
  );
}
