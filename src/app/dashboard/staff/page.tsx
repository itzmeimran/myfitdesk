import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listStaffMemberships, listPendingInvitations } from "@/features/staff/queries";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { InviteStaffForm } from "./InviteStaffForm";
import { revokeInvitation } from "./actions";

export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const isOwner = ctx.role === "owner";
  const supabase = await createClient();

  const [staff, invitations] = await Promise.all([
    listStaffMemberships(supabase, ctx.organization.id),
    isOwner ? listPendingInvitations(supabase, ctx.organization.id) : Promise.resolve([]),
  ]);

  const branchName = (branchId: string | null) =>
    branchId ? (ctx.branches.find((b) => b.id === branchId)?.name ?? "Unknown branch") : "All branches";

  return (
    <div className="flex flex-col gap-5 px-4 py-5">
      {isOwner ? <InviteStaffForm branches={ctx.branches} /> : null}

      <div className="flex flex-col">
        <span className="mb-2 text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {staff.length} staff member{staff.length === 1 ? "" : "s"}
        </span>

        <div className="flex flex-col">
          {staff.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3 border-b border-line py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">{s.email}</span>
                <span className="text-[10.5px] text-mute">{branchName(s.branch_id)}</span>
              </div>
              <span className="flex-shrink-0 bg-sand px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
                {s.role}
              </span>
            </div>
          ))}
        </div>
      </div>

      {isOwner ? (
        <div className="flex flex-col">
          <span className="mb-2 text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
            {invitations.length} pending invitation{invitations.length === 1 ? "" : "s"}
          </span>

          {invitations.length > 0 ? (
            <div className="flex flex-col">
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-3 border-b border-line py-3"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-bold">{inv.email}</span>
                    <span className="text-[10.5px] text-mute">
                      {inv.role} · {branchName(inv.branch_id)}
                    </span>
                  </div>
                  <form action={revokeInvitation}>
                    <input type="hidden" name="invitationId" value={inv.id} />
                    <button
                      type="submit"
                      className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
                    >
                      Revoke
                    </button>
                  </form>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
