import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import {
  listPlans,
  listPlanGroups,
  listPlanGroupAccessWindows,
  countActiveSubscriptionsByPlan,
} from "@/features/plans/queries";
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
  // Every gym should always have at least its own "General" default group
  // to pick from when creating the very first plan — resolve_plan_group_id
  // (migration 0067) otherwise only creates it lazily, the first time a
  // plan or membership actually needs one, which for a brand-new gym with
  // zero plans yet would leave this page's group picker empty.
  await supabase.rpc("resolve_plan_group_id", {
    p_organization_id: ctx.organization.id,
    p_gym_id: ctx.currentBranch.gym_id,
  });
  const [plans, groups, usage] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listPlans(client, ctx.organization.id, ctx.currentBranch!.gym_id),
        listPlanGroups(client, ctx.organization.id, ctx.currentBranch!.gym_id),
        countActiveSubscriptionsByPlan(client, ctx.organization.id),
      ]),
    "dashboard/plans",
  );
  const accessWindows = await withTransientRetry(
    supabase,
    (client) => listPlanGroupAccessWindows(client, ctx.organization.id, groups.map((group) => group.id)),
    "dashboard/plans/access-schedules",
  );
  const isOwner = ctx.role === "owner";

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <PlansBoard
        plans={plans}
        groups={groups}
        accessWindows={accessWindows}
        usage={Object.fromEntries(usage)}
        isOwner={isOwner}
        gstDefaultPercent={ctx.organization.gst_default_percent ?? null}
      />
    </div>
  );
}
