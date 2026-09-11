import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listLeads, summarizeLeads } from "@/features/leads/queries";
import { LeadsBoard } from "@/features/leads/components/LeadsBoard";
import { listActivePlans } from "@/features/subscriptions/queries";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to list leads for yet.</div>;
  }

  const isOwnerOrStaff = ctx.role === "owner" || ctx.role === "staff";
  const supabase = await createClient();
  const [leads, plans, staffDirectory] = await Promise.all([
    isOwnerOrStaff ? listLeads(supabase, ctx.organization.id, ctx.currentBranch.id) : Promise.resolve([]),
    listActivePlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id),
    listStaffDirectory(supabase, ctx.organization.id),
  ]);

  const staff = staffDirectory
    .filter((s) => (s.role === "owner" || s.role === "staff") && (s.branch_id === null || s.branch_id === ctx.currentBranch!.id))
    .map((s) => ({ id: s.id, name: realName({ firstName: s.first_name, lastName: s.last_name }) ?? "Unnamed" }));

  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <h1 className="font-display text-[22px] tracking-[-0.02em]">Leads</h1>
      <LeadsBoard
        leads={leads}
        summary={summarizeLeads(leads)}
        plans={plans.map((p) => ({ id: p.id, name: p.name }))}
        staff={staff}
        isOwnerOrStaff={isOwnerOrStaff}
        branchSuffix={branchSuffix}
      />
    </div>
  );
}
