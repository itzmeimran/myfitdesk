import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listMembers } from "@/features/members/queries";
import { listActivePlans } from "@/features/subscriptions/queries";
import { AddMemberWizard } from "@/features/members/components/AddMemberWizard";
import { resolveBranchParam } from "@/core/navigation/branch-param";

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const branchParam = resolveBranchParam(await searchParams);
  const ctx = await getSessionContext(branchParam);

  if (!ctx.currentBranch) {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute">
        No branch to list members for yet.
      </div>
    );
  }

  const supabase = await createClient();
  const [members, plans] = await Promise.all([
    listMembers(supabase, ctx.organization.id, ctx.currentBranch.id),
    listActivePlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id),
  ]);

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {members.length} member{members.length === 1 ? "" : "s"}
        </span>
        <AddMemberWizard plans={plans} branches={ctx.branches} defaultBranchId={ctx.currentBranch.id} />
      </div>

      {members.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No members match</span>
          <p className="text-[12px] text-mute">Add the first member above.</p>
        </div>
      ) : (
        <div className="flex flex-col">
          {members.map((m) => (
            <Link
              key={m.id}
              href={
                ctx.currentBranch
                  ? `/dashboard/members/${m.id}?branch=${ctx.currentBranch.id}`
                  : `/dashboard/members/${m.id}`
              }
              className="flex items-center gap-3 border-b border-line py-3 transition-colors hover:bg-sand/40"
            >
              <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-sand text-[11.5px] font-bold">
                {(m.first_name[0] ?? "").toUpperCase()}
                {(m.last_name?.[0] ?? "").toUpperCase()}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">
                  {m.first_name} {m.last_name ?? ""}
                </span>
                <span className="text-[10.5px] text-mute">
                  {m.phone_e164 ?? "no phone"} · joined{" "}
                  {new Date(m.joined_on).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                  })}
                </span>
              </div>
              <span className="flex-shrink-0 bg-sand px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
                {m.status}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
