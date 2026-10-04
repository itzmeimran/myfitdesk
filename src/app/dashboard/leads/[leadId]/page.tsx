import { notFound } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { getLead, listLeadActivities } from "@/features/leads/queries";
import { LeadDetailView } from "@/features/leads/components/LeadDetailView";
import { listActivePlans } from "@/features/subscriptions/queries";
import { planChoiceLabel } from "@/features/subscriptions/plan-label";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";
import { todayIsoInTimeZone } from "@/core/membership/status";

export default async function LeadDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ leadId: string }>;
  searchParams: Promise<{ branch?: string }>;
}) {
  const { leadId } = await params;
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch selected.</div>;
  }
  if (ctx.role !== "owner" && ctx.role !== "staff") {
    return <div className="px-4 py-10 text-center text-sm text-mute">Leads are visible to the gym owner and staff.</div>;
  }

  const supabase = await createClient();
  const [lead, plans, staffDirectory] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        getLead(client, ctx.organization.id, ctx.currentBranch!.id, leadId),
        listActivePlans(client, ctx.organization.id, ctx.currentBranch!.gym_id),
        listStaffDirectory(client, ctx.organization.id),
      ]),
    "dashboard/leads/[leadId]",
  );

  if (!lead) notFound();

  const activities = await withTransientRetry(
    supabase,
    (client) => listLeadActivities(client, ctx.organization.id, leadId),
    "dashboard/leads/[leadId]: listLeadActivities",
  );
  const todayIso = todayIsoInTimeZone(ctx.currentBranch.timezone ?? ctx.organization.default_timezone);

  const staff = staffDirectory
    .filter((s) => (s.role === "owner" || s.role === "staff") && (s.branch_id === null || s.branch_id === ctx.currentBranch!.id))
    .map((s) => ({ id: s.id, name: realName({ firstName: s.first_name, lastName: s.last_name }) ?? "Unnamed" }));

  const assignedStaffName = lead.assigned_staff_id
    ? staffDirectory
        .filter((s) => s.id === lead.assigned_staff_id)
        .map((s) => realName({ firstName: s.first_name, lastName: s.last_name }))[0] ?? null
    : null;
  const interestedPlanName = lead.interested_plan_id
    ? plans.find((p) => p.id === lead.interested_plan_id)?.name ?? null
    : null;

  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <LeadDetailView
        lead={lead}
        plans={plans.map((p) => ({ id: p.id, name: planChoiceLabel(p.name, p.group_name) }))}
        staff={staff}
        assignedStaffName={assignedStaffName}
        interestedPlanName={interestedPlanName}
        activities={activities}
        todayIso={todayIso}
        branchSuffix={branchSuffix}
      />
    </div>
  );
}
