import { getSessionContext } from "@/core/auth/get-session-context";
import { canSeeFinancialReports } from "@/core/auth/permissions";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { getBranchStats } from "@/features/dashboard/queries";
import { CreateBranchSheet } from "@/features/branches/components/CreateBranchSheet";
import { EditBranchSheet } from "@/features/branches/components/EditBranchSheet";
import { SwitchBranchButton } from "@/features/branches/components/SwitchBranchButton";
import { archiveBranch, unarchiveBranch } from "@/features/branches/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { PageHeader } from "@/components/PageHeader";
import { ArchiveIcon, UnarchiveIcon, ConfirmIcon } from "@/core/ui/icons";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { formatMinor } from "@/core/money/format";

export default async function BranchesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const isOwner = ctx.role === "owner";

  const supabase = await createClient();
  const stats = await withTransientRetry(
    supabase,
    (client) => getBranchStats(client, ctx.organization.id, ctx.branches, canSeeFinancialReports(ctx.role)),
    "dashboard/branches",
  );
  const statusById = new Map(ctx.branches.map((b) => [b.id, b.status]));

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <PageHeader
        eyebrow="Administration"
        title="Branches"
        subtitle={`${ctx.branches.length} branch${ctx.branches.length === 1 ? "" : "es"}`}
        actions={isOwner ? <CreateBranchSheet /> : null}
      />

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {stats.map((b) => {
          const current = b.id === ctx.currentBranch?.id;
          const status = statusById.get(b.id) ?? "active";
          const archived = status === "archived";
          return (
            <div
              key={b.id}
              className={`flex flex-col border-[1.5px] border-line transition-shadow ${
                current ? "shadow-[0_0_0_1.5px_var(--color-ink)]" : ""
              } ${archived ? "opacity-70" : ""}`}
            >
              <div className="flex items-center justify-between gap-2.5 bg-ink px-3.5 py-3">
                <span className="min-w-0 truncate text-[14px] font-bold text-paper">{b.name}</span>
                {archived ? (
                  <span className="flex-shrink-0 px-1.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute3">
                    Archived
                  </span>
                ) : current ? (
                  <span className="flex flex-shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-[0.1em] text-hi">
                    <ConfirmIcon size={11} aria-hidden />
                    Viewing
                  </span>
                ) : (
                  <SwitchBranchButton href={`/dashboard/branches?branch=${b.id}`} />
                )}
              </div>

              <div className="grid grid-cols-3 border-t-[1.5px] border-line">
                <div className="flex min-w-0 flex-col gap-0.5 p-2.5 sm:p-3.5">
                  <span className="text-[9px] font-bold uppercase tracking-[0.11em] text-mute">
                    Active
                  </span>
                  <span className="truncate font-display text-[15px] leading-none tracking-[-0.02em] sm:text-[18px]">
                    {b.active}
                  </span>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5 border-l-[1.5px] border-line p-2.5 sm:p-3.5">
                  <span className="text-[9px] font-bold uppercase tracking-[0.11em] text-mute">
                    Expiring
                  </span>
                  <span className="truncate font-display text-[15px] leading-none tracking-[-0.02em] text-accent sm:text-[18px]">
                    {b.expiring}
                  </span>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5 border-l-[1.5px] border-line p-2.5 sm:p-3.5">
                  <span className="text-[9px] font-bold uppercase tracking-[0.11em] text-mute">
                    Revenue
                  </span>
                  <span
                    title={formatMinor(b.revenueMinor, b.currency)}
                    className="truncate font-display text-[15px] leading-none tracking-[-0.02em] text-accent sm:text-[18px]"
                  >
                    {formatMinor(b.revenueMinor, b.currency)}
                  </span>
                </div>
              </div>

              {isOwner ? (
                <div className="grid grid-cols-2 border-t-[1.5px] border-line">
                  <EditBranchSheet branchId={b.id} name={b.name} />
                  {archived ? (
                    <form action={unarchiveBranch} className="border-l-[1.5px] border-line">
                      <input type="hidden" name="branchId" value={b.id} />
                      <SubmitButton
                        icon={UnarchiveIcon}
                        pendingLabel="Unarchiving…"
                        className="press-scale min-h-[44px] w-full border-none text-[11.5px] font-bold text-mute transition-colors hover:bg-sand hover:text-ink"
                      >
                        Unarchive
                      </SubmitButton>
                    </form>
                  ) : (
                    <form action={archiveBranch} className="border-l-[1.5px] border-line">
                      <input type="hidden" name="branchId" value={b.id} />
                      <SubmitButton
                        icon={ArchiveIcon}
                        pendingLabel="Archiving…"
                        className="press-scale min-h-[44px] w-full border-none text-[11.5px] font-bold text-mute transition-colors hover:bg-accent/8 hover:text-accent"
                      >
                        Archive
                      </SubmitButton>
                    </form>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {ctx.branches.length > 1 ? (
        <p className="text-[11.5px] leading-relaxed text-mute">
          You&apos;re working from {ctx.currentBranch?.name}. Switch above, or from the branch
          name in the header — every screen follows the active branch.
        </p>
      ) : null}
    </div>
  );
}
