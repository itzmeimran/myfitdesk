import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { todayIsoInTimeZone } from "@/core/membership/status";
import {
  DEFAULT_LEADS_PAGE_SIZE,
  LEADS_PAGE_SIZES,
  LEAD_SOURCE_FILTERS,
  LEAD_STATUS_FILTERS,
  type LeadSourceFilter,
  type LeadStatusFilter,
} from "@/features/leads/board-filters";
import {
  listLeadsPage,
  type LeadBoardPage,
} from "@/features/leads/queries";
import { LeadsBoard } from "@/features/leads/components/LeadsBoard";
import { AddLeadSheet } from "@/features/leads/components/AddLeadSheet";
import { listActivePlans } from "@/features/subscriptions/queries";
import { planChoiceLabel } from "@/features/subscriptions/plan-label";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";
import { PageHeader } from "@/components/PageHeader";

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{
    branch?: string;
    status?: string;
    source?: string;
    q?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const sp = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(sp));
  const statusFilter: LeadStatusFilter = LEAD_STATUS_FILTERS.includes(sp.status as LeadStatusFilter)
    ? (sp.status as LeadStatusFilter)
    : "all";
  const sourceFilter: LeadSourceFilter = LEAD_SOURCE_FILTERS.includes(sp.source as LeadSourceFilter)
    ? (sp.source as LeadSourceFilter)
    : "all";
  const query = sp.q?.trim().slice(0, 100) ?? "";
  const requestedPage = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const parsedPageSize = Number.parseInt(sp.pageSize ?? "", 10);
  const pageSize = LEADS_PAGE_SIZES.includes(parsedPageSize as (typeof LEADS_PAGE_SIZES)[number])
    ? parsedPageSize
    : DEFAULT_LEADS_PAGE_SIZE;

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to list leads for yet.</div>;
  }

  const isOwnerOrStaff = ctx.role === "owner" || ctx.role === "staff";
  const todayIso = todayIsoInTimeZone(ctx.currentBranch.timezone);
  const supabase = await createClient();
  const emptyLeadPage: LeadBoardPage = {
    leads: [],
    summary: {
      total: 0,
      byStatus: { new: 0, contacted: 0, follow_up: 0, trial: 0, converted: 0, lost: 0 },
      conversionRate: 0,
      bySource: [],
    },
    filteredTotal: 0,
    page: 1,
    pageSize,
    totalPages: 1,
  };
  const [leadPage, plans, staffDirectory] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        isOwnerOrStaff
          ? listLeadsPage(client, ctx.organization.id, ctx.currentBranch!.id, {
              status: statusFilter,
              source: sourceFilter,
              query,
              todayIso,
              page: requestedPage,
              pageSize,
            })
          : Promise.resolve(emptyLeadPage),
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
        leads={leadPage.leads}
        summary={leadPage.summary}
        filteredTotal={leadPage.filteredTotal}
        page={leadPage.page}
        pageSize={leadPage.pageSize}
        staff={staff}
        isOwnerOrStaff={isOwnerOrStaff}
        branchSuffix={branchSuffix}
        initialStatusFilter={statusFilter}
        initialSourceFilter={sourceFilter}
        initialQuery={query}
        todayIso={todayIso}
      />
    </div>
  );
}
