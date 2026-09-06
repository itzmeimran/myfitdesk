import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listPlans, countActiveSubscriptionsByPlan } from "@/features/plans/queries";
import { PlansBoard } from "@/features/plans/components/PlansBoard";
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
  const [plans, usage] = await Promise.all([
    listPlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id),
    countActiveSubscriptionsByPlan(supabase, ctx.organization.id),
  ]);
  const totalOnAPlan = [...usage.values()].reduce((sum, n) => sum + n, 0);
  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <PlansBoard
        plans={plans}
        usage={Object.fromEntries(usage)}
        totalOnAPlan={totalOnAPlan}
        isOwner={isOwner}
      />
    </div>
  );
}
