import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { listActivePlans } from "@/features/subscriptions/queries";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";
import { AddMemberForm } from "@/features/members/components/AddMemberForm";
import { getSmartAccessState } from "@/features/smart-access/queries";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { BackIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * The dedicated "Add member" screen — everything the old 3-step
 * AddMemberWizard sheet collected, on one page. Loads exactly what that
 * wizard was handed as props by the Members list (active plans, active
 * branches, this branch's trainers), so the form itself is unchanged
 * whether it is reached from here or embedded in the global Add-payment
 * flow.
 */
export default async function NewMemberPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(sp));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to add a member to yet.
      </div>
    );
  }

  // trainer-roles audit #5: the "Add member" button that links here is now
  // hidden for trainer on the Members list, but the route itself had no gate
  // of its own — reachable directly by URL, matching every other
  // owner/staff-only page's own convention (see expenses/page.tsx).
  if (ctx.role === "trainer") {
    return (
      <div className="px-4 py-10">
        <EmptyState title="Owner or staff only" body="Only an owner or staff member can add a member." />
      </div>
    );
  }

  if (!ctx.billing.canWrite) {
    return (
      <div className="px-4 py-10">
        <EmptyState title="Subscription expired" body="Renew under Settings → Billing before adding another member." />
      </div>
    );
  }

  const supabase = await createClient();
  const [plans, staff, smartAccess] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listActivePlans(client, ctx.organization.id, ctx.currentBranch!.gym_id),
        listStaffDirectory(client, ctx.organization.id),
        getSmartAccessState(client, ctx.organization.id),
      ]),
    "dashboard/members/new",
  );
  const trainers = staff
    .filter((s) => s.role === "trainer" && s.branch_id)
    .map((s) => ({
      id: s.id,
      name: realName({ firstName: s.first_name, lastName: s.last_name }) ?? "Unnamed trainer",
      branchId: s.branch_id as string,
    }));

  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8">
      <div>
        <Link
          href={`/dashboard/members${branchSuffix}`}
          className="flex w-fit items-center gap-2 text-[11px] font-bold text-accent transition-colors hover:text-ink"
        >
          <BackIcon size={ICON_SIZE.button} aria-hidden />
          Members
        </Link>
      </div>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-xl tracking-[-0.02em]">Add member</h1>
        <p className="text-[12px] text-mute">
          Fields marked <span className="text-accent">*</span> are required. Everything else is
          optional and can be filled in later from their profile.
        </p>
      </div>

      <AddMemberForm
        plans={plans}
        branches={ctx.branches.filter((b) => b.status === "active")}
        defaultBranchId={ctx.currentBranch.id}
        trainers={trainers}
        branchSuffix={branchSuffix}
        smartAccessActive={smartAccess.active}
      />
    </div>
  );
}
