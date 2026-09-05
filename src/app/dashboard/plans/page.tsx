import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listPlans, countActiveSubscriptionsByPlan } from "@/features/plans/queries";
import { archivePlan, unarchivePlan } from "@/features/plans/actions";
import { CreatePlanSheet } from "@/features/plans/components/CreatePlanSheet";
import { EditPlanSheet } from "@/features/plans/components/EditPlanSheet";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { SubmitButton } from "@/components/SubmitButton";
import { ArchiveIcon, UnarchiveIcon } from "@/core/ui/icons";
import { statusPillClass } from "@/core/ui/status-style";

export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to list plans for yet.
      </div>
    );
  }

  const supabase = await createClient();
  const [plans, usage] = await Promise.all([
    listPlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id),
    countActiveSubscriptionsByPlan(supabase, ctx.organization.id),
  ]);
  const totalOnAPlan = [...usage.values()].reduce((sum, n) => sum + n, 0);
  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {plans.length} plan{plans.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="flex flex-col">
        {plans.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
            <span className="font-display text-base">No plans yet</span>
            <p className="text-[12px] text-mute">
              {isOwner
                ? "Create the first plan below."
                : "Ask an owner to add a plan."}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 md:grid md:grid-cols-2">
            {plans.map((p) => {
              const members = usage.get(p.id) ?? 0;
              const share = totalOnAPlan > 0 ? Math.round((members / totalOnAPlan) * 100) : 0;
              return (
                <div key={p.id} className="flex flex-col gap-2.5 border-[1.5px] border-line p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-[13px] font-bold">{p.name}</span>
                      <span className="text-[10.5px] text-mute">
                        {p.duration_days} days · {formatMinor(p.list_price_minor, p.currency)}
                      </span>
                    </div>
                    <div className="flex flex-shrink-0 items-center gap-2">
                      <span
                        className={`px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(p.status)}`}
                      >
                        {p.status}
                      </span>
                      {isOwner ? (
                        <EditPlanSheet
                          planId={p.id}
                          name={p.name}
                          durationDays={p.duration_days}
                          priceRupees={(p.list_price_minor / 100).toFixed(2)}
                        />
                      ) : null}
                      {isOwner && p.status === "active" ? (
                        <form action={archivePlan}>
                          <input type="hidden" name="planId" value={p.id} />
                          <SubmitButton
                            icon={ArchiveIcon}
                            pendingLabel="Archiving…"
                            className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
                          >
                            Archive
                          </SubmitButton>
                        </form>
                      ) : null}
                      {isOwner && p.status === "archived" ? (
                        <form action={unarchivePlan}>
                          <input type="hidden" name="planId" value={p.id} />
                          <SubmitButton
                            icon={UnarchiveIcon}
                            pendingLabel="Unarchiving…"
                            className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
                          >
                            Unarchive
                          </SubmitButton>
                        </form>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex h-1.5 bg-sand">
                    <span className="bg-ink" style={{ width: `${share}%` }} />
                  </div>
                  <span className="text-[10.5px] text-mute">
                    {members} member{members === 1 ? "" : "s"} on this plan
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {isOwner ? <CreatePlanSheet /> : null}
    </div>
  );
}
