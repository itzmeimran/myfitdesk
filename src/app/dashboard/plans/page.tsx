import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listPlans } from "@/features/plans/queries";
import { archivePlan } from "@/features/plans/actions";
import { CreatePlanForm } from "@/features/plans/components/CreatePlanForm";
import { formatMinor } from "@/core/money/format";
import { resolveBranchParam } from "@/core/navigation/branch-param";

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
  const plans = await listPlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id);
  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5">
      {isOwner ? <CreatePlanForm /> : null}

      <div className="flex flex-col">
        <span className="mb-2 text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {plans.length} plan{plans.length === 1 ? "" : "s"}
        </span>

        {plans.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
            <span className="font-display text-base">No plans yet</span>
            <p className="text-[12px] text-mute">
              {isOwner
                ? "Add the first plan above."
                : "Ask an owner to add a plan."}
            </p>
          </div>
        ) : (
          <div className="flex flex-col">
            {plans.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 border-b border-line py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[13px] font-bold">{p.name}</span>
                  <span className="text-[10.5px] text-mute">
                    {p.duration_days} days · {formatMinor(p.list_price_minor, p.currency)}
                  </span>
                </div>
                <div className="flex flex-shrink-0 items-center gap-2">
                  <span className="bg-sand px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
                    {p.status}
                  </span>
                  {isOwner && p.status === "active" ? (
                    <form action={archivePlan}>
                      <input type="hidden" name="planId" value={p.id} />
                      <button
                        type="submit"
                        className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
                      >
                        Archive
                      </button>
                    </form>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
