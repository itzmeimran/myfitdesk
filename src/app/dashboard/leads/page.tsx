import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { listLeads, summarizeLeads, type LeadStatus } from "@/features/leads/queries";
import { LeadsBoard } from "@/features/leads/components/LeadsBoard";
import { AddLeadSheet } from "@/features/leads/components/AddLeadSheet";
import { listActivePlans } from "@/features/subscriptions/queries";
import { planChoiceLabel } from "@/features/subscriptions/plan-label";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";
import { PageHeader } from "@/components/PageHeader";

const VALID_STATUS_FILTERS = new Set<string>([
  "new",
  "contacted",
  "follow_up",
  "trial",
  "converted",
  "lost",
  "due_follow_up",
]);

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; status?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(sp));
  const initialStatusFilter = (
    sp.status && VALID_STATUS_FILTERS.has(sp.status) ? sp.status : "all"
  ) as LeadStatus | "all" | "due_follow_up";

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to list leads for yet.</div>;
  }

  const isOwnerOrStaff = ctx.role === "owner" || ctx.role === "staff";
  const supabase = await createClient();
  const [leads, plans, staffDirectory] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        isOwnerOrStaff ? listLeads(client, ctx.organization.id, ctx.currentBranch!.id) : Promise.resolve([]),
        listActivePlans(client, ctx.organization.id, ctx.currentBranch!.gym_id),
        listStaffDirectory(client, ctx.organization.id),
      ]),
    "dashboard/leads",
  );

  const staff = staffDirectory
    .filter((s) => (s.role === "owner" || s.role === "staff") && (s.branch_id === null || s.branch_id === ctx.currentBranch!.id))
    .map((s) => ({ id: s.id, name: realName({ firstName: s.first_name, lastName: s.last_name }) ?? "Unnamed" }));

  const plansForForm = plans.map((p) => ({ id: p.id, name: planChoiceLabel(p.name, p.group_name) }));
  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <PageHeader
        eyebrow="People"
        title="Leads"
        actions={isOwnerOrStaff ? <AddLeadSheet plans={plansForForm} staff={staff} label="Add a lead" variant="primary" /> : null}
      />
      <LeadsBoard
        leads={leads}
        summary={summarizeLeads(leads)}
        staff={staff}
        isOwnerOrStaff={isOwnerOrStaff}
        branchSuffix={branchSuffix}
        initialStatusFilter={initialStatusFilter}
      />
    </div>
  );
}
