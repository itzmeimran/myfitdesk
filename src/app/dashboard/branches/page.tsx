import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { canSeeFinancialReports } from "@/core/auth/permissions";
import { createClient } from "@/core/db/server-client";
import { getBranchStats } from "@/features/dashboard/queries";
import { CreateBranchForm } from "@/features/branches/components/CreateBranchForm";
import { EditBranchSheet } from "@/features/branches/components/EditBranchSheet";
import { archiveBranch, unarchiveBranch } from "@/features/branches/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ArchiveIcon, UnarchiveIcon, ConfirmIcon, BranchesIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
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
  const stats = await getBranchStats(
    supabase,
    ctx.organization.id,
    ctx.branches,
    canSeeFinancialReports(ctx.role),
  );
  const statusById = new Map(ctx.branches.map((b) => [b.id, b.status]));

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      {isOwner ? <CreateBranchForm /> : null}

      <div className="flex flex-col gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {ctx.branches.length} branch{ctx.branches.length === 1 ? "" : "es"}
        </span>

        <div className="flex flex-col gap-3">
          {stats.map((b) => {
            const current = b.id === ctx.currentBranch?.id;
            const status = statusById.get(b.id) ?? "active";
            const archived = status === "archived";
            return (
              <div
                key={b.id}
                className={`flex flex-col gap-3 border-[1.5px] p-3.5 ${
                  current ? "border-ink" : "border-line"
                } ${archived ? "opacity-70" : ""}`}
              >
                <div className="flex items-center justify-between gap-2.5">
                  <span className="text-[14px] font-bold">{b.name}</span>
                  <span
                    className={`px-1.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] ${
                      archived ? "bg-sand text-mute" : current ? "bg-ink text-paper" : "bg-sand text-mute"
                    }`}
                  >
                    {archived ? "Archived" : current ? "Viewing" : "Branch"}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[9px] font-bold uppercase tracking-[0.11em] text-mute">
                      Active
                    </span>
                    <span className="font-display text-[17px]">{b.active}</span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[9px] font-bold uppercase tracking-[0.11em] text-mute">
                      Expiring
                    </span>
                    <span className="font-display text-[17px] text-accent">{b.expiring}</span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[9px] font-bold uppercase tracking-[0.11em] text-mute">
                      Revenue
                    </span>
                    <span className="font-display text-[17px]">
                      {formatMinor(b.revenueMinor, b.currency)}
                    </span>
                  </div>
                </div>

                {!archived &&
                  (current ? (
                    <button
                      type="button"
                      disabled
                      className="flex min-h-[40px] items-center justify-center gap-2 border-[1.5px] border-ink bg-sand text-[11.5px] font-bold text-ink"
                    >
                      <ConfirmIcon size={ICON_SIZE.button} aria-hidden />
                      Currently viewing
                    </button>
                  ) : (
                    <Link
                      href={`/dashboard/branches?branch=${b.id}`}
                      className="flex min-h-[40px] items-center justify-center gap-2 border-[1.5px] border-ink text-[11.5px] font-bold text-ink transition hover:bg-ink hover:text-paper"
                    >
                      <BranchesIcon size={ICON_SIZE.button} aria-hidden />
                      Switch to this branch
                    </Link>
                  ))}

                {isOwner ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <EditBranchSheet branchId={b.id} name={b.name} />
                    {archived ? (
                      <form action={unarchiveBranch}>
                        <input type="hidden" name="branchId" value={b.id} />
                        <SubmitButton
                          icon={UnarchiveIcon}
                          pendingLabel="Unarchiving…"
                          className="flex min-h-[40px] w-full items-center justify-center border-[1.5px] border-line text-[11.5px] font-bold text-mute transition hover:border-ink hover:text-ink"
                        >
                          Unarchive
                        </SubmitButton>
                      </form>
                    ) : (
                      <form action={archiveBranch}>
                        <input type="hidden" name="branchId" value={b.id} />
                        <SubmitButton
                          icon={ArchiveIcon}
                          pendingLabel="Archiving…"
                          className="flex min-h-[40px] w-full items-center justify-center border-[1.5px] border-line text-[11.5px] font-bold text-mute transition hover:border-accent hover:text-accent"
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
    </div>
  );
}
