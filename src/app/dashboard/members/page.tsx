import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listMembersWithStatus } from "@/features/members/queries";
import { listActivePlans } from "@/features/subscriptions/queries";
import { AddMemberWizard } from "@/features/members/components/AddMemberWizard";
import { MembersFilterBar } from "@/features/members/components/MembersFilterBar";
import { MembersPager } from "@/features/members/components/MembersPager";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { statusPillClass } from "@/core/ui/status-style";

const STATUSES: readonly string[] = ["Active", "Expiring", "Expired"];
const PAGE_SIZES = [3, 5, 6, 10, 25];

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{
    branch?: string;
    q?: string;
    status?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const sp = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(sp));

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to list members for yet.
      </div>
    );
  }

  const supabase = await createClient();
  const [allMembers, plans] = await Promise.all([
    listMembersWithStatus(supabase, ctx.organization.id, ctx.currentBranch.id, sp.q),
    listActivePlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id),
  ]);

  const statusFilter = sp.status && STATUSES.includes(sp.status) ? sp.status : null;
  const filtered = statusFilter ? allMembers.filter((m) => m.status === statusFilter) : allMembers;

  const pageSize = PAGE_SIZES.includes(Number(sp.pageSize)) ? Number(sp.pageSize) : 6;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(1, Number(sp.page) || 1), totalPages);
  const pageItems = filtered.slice((page - 1) * pageSize, page * pageSize);

  const branchSuffix = `?branch=${ctx.currentBranch.id}`;

  return (
<<<<<<< Updated upstream
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {members.length} member{members.length === 1 ? "" : "s"}
        </span>
        <AddMemberWizard plans={plans} branches={ctx.branches} defaultBranchId={ctx.currentBranch.id} />
      </div>
=======
    <div className="flex flex-col gap-4 px-4 py-5">
      <MembersFilterBar addTrigger={<AddMemberWizard plans={plans} compact />} />
>>>>>>> Stashed changes

      {allMembers.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No members yet</span>
          <p className="text-[12px] text-mute">Add the first member above.</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No members match</span>
          <p className="text-[12px] text-mute">Try another name, number or filter.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-col">
            {pageItems.map((m) => (
              <Link
                key={m.id}
                href={`/dashboard/members/${m.id}${branchSuffix}`}
                className="flex items-center gap-3 border-b border-line py-3 transition-colors hover:bg-sand/40"
              >
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-sand text-[11.5px] font-bold">
                  {m.initials}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13px] font-bold">{m.name}</span>
                  <span className="text-[10.5px] text-mute">
                    {m.planName ?? "No plan"} · {m.phone ?? "no phone"}
                  </span>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-1">
                  <span
                    className={`px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(m.status)}`}
                  >
                    {m.status}
                  </span>
                  {m.endsOn ? (
                    <span className="text-[10px] text-mute">
                      {m.status === "Expired" ? "ended" : "ends"}{" "}
                      {new Date(m.endsOn).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                    </span>
                  ) : null}
                </div>
              </Link>
            ))}
          </div>
          <MembersPager total={filtered.length} page={page} pageSize={pageSize} unit="members" />
        </>
      )}
    </div>
  );
}
