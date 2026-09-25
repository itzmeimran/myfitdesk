import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import {
  listStaffMemberships,
  listStaffDirectory,
  listPendingInvitations,
  type StaffMembershipRow,
} from "@/features/staff/queries";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { InviteStaffForm } from "./InviteStaffForm";
import { CreateStaffLoginForm } from "./CreateStaffLoginForm";
import { revokeInvitation, removeStaffMember } from "./actions";
import { EditStaffMemberSheet } from "./EditStaffMemberSheet";
import { ResetStaffLoginPasswordSheet } from "./ResetStaffLoginPasswordSheet";
import { SubmitButton } from "@/components/SubmitButton";
import { RemoveMemberIcon, RejectIcon } from "@/core/ui/icons";
import { displayName, realName } from "@/core/text/display-name";
import { statusPillClass } from "@/core/ui/status-style";

export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const isOwner = ctx.role === "owner";
  const supabase = await createClient();

  // Two shapes on purpose (audit M-15, migration 0052). The directory is
  // names/roles/branches for everyone and is readable by every role — it is
  // what the headcount cards below are built from. The full rows carry
  // email and login username and are owner-only at the database now, so a
  // non-owner asking for them would get back only their own row; the page
  // therefore doesn't ask.
  const [directory, staff, invitations] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listStaffDirectory(client, ctx.organization.id),
        isOwner ? listStaffMemberships(client, ctx.organization.id) : Promise.resolve([]),
        isOwner ? listPendingInvitations(client, ctx.organization.id) : Promise.resolve([]),
      ]),
    "dashboard/staff",
  );

  // One list to render. An owner gets the contact details; everyone else
  // gets the same people without them, rather than a list of just
  // themselves next to a headcount saying three.
  const people = isOwner
    ? staff.map((s) => ({
        id: s.id,
        user_id: s.user_id,
        first_name: s.first_name,
        last_name: s.last_name,
        role: s.role,
        branch_id: s.branch_id,
        email: s.email as string | null,
        username: s.username as string | null,
      }))
    : directory.map((s) => ({
        id: s.id,
        user_id: s.user_id,
        first_name: s.first_name,
        last_name: s.last_name,
        role: s.role as StaffMembershipRow["role"],
        branch_id: s.branch_id,
        email: null as string | null,
        username: null as string | null,
      }));

  const branchName = (branchId: string | null) =>
    branchId ? (ctx.branches.find((b) => b.id === branchId)?.name ?? "Unknown branch") : "All branches";

  const roleCounts = { owner: 0, staff: 0, trainer: 0 } as Record<string, number>;
  for (const s of directory) roleCounts[s.role] = (roleCounts[s.role] ?? 0) + 1;

  const ROLE_INFO = [
    {
      role: "owner",
      name: "Owner",
      scope: "Full access across every branch, including billing and roles.",
      perms: ["All branches", "Payments", "Roles", "Settings"],
    },
    {
      role: "staff",
      name: "Staff",
      scope: "Front desk. Adds members, records payments, sends reminders for their branch.",
      perms: ["One branch", "Members", "Payments", "Check-in"],
    },
    {
      role: "trainer",
      name: "Trainer",
      scope: "Sees members on their branch. No payment access.",
      perms: ["One branch", "Members (read-only)"],
    },
  ] as const;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-2xl tracking-[-0.025em]">Roles</h1>
        <p className="text-[11.5px] leading-relaxed text-mute">
          Roles decide what each person sees. Access is granted per branch.
        </p>
      </div>

      <div className="flex flex-col gap-3 md:grid md:grid-cols-3">
        {ROLE_INFO.map((r) => (
          <div key={r.role} className="flex flex-col gap-2.5 border-[1.5px] border-line p-3.5">
            <div className="flex items-center justify-between gap-2.5">
              <span className="text-[14px] font-bold">{r.name}</span>
              <span className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">
                {roleCounts[r.role] ?? 0} {roleCounts[r.role] === 1 ? "person" : "people"}
              </span>
            </div>
            <span className="text-[11.5px] leading-relaxed text-mute">{r.scope}</span>
            <div className="flex flex-wrap gap-1.5">
              {r.perms.map((p) => (
                <span key={p} className="border border-line px-2 py-1 text-[10.5px] font-bold">
                  {p}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>

      {isOwner ? (
        <div className="flex flex-col gap-3 md:grid md:grid-cols-2">
          <InviteStaffForm branches={ctx.branches.filter((b) => b.status === "active")} />
          <CreateStaffLoginForm branches={ctx.branches.filter((b) => b.status === "active")} />
        </div>
      ) : null}

      <div className="flex flex-col">
        <span className="mb-2 text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {people.length} {people.length === 1 ? "person" : "people"}
        </span>

        <div className="flex flex-col">
          {people.map((s) => {
            // A non-owner's rows carry no email now (M-15), and
            // displayName's fallbacks assume one — with nothing to work
            // from it returns "there", which is not a person's name. So
            // prefer the real name, fall back to the email-derived form
            // only when there IS an email, and say "Unnamed" otherwise.
            const name =
              realName({ firstName: s.first_name, lastName: s.last_name }) ??
              (s.email ? displayName({ firstName: null, lastName: null, email: s.email }) : "Unnamed");
            return (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13px] font-bold">{name}</span>
                  <span className="truncate text-[10.5px] text-mute">
                    {branchName(s.branch_id)}
                    {s.username ? ` · @${s.username}` : s.email && name !== s.email ? ` · ${s.email}` : ""}
                  </span>
                </div>
                <span className="flex-shrink-0 bg-sand px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
                  {s.role}
                </span>
                {isOwner && s.user_id !== ctx.userId ? (
                  <div className="flex flex-shrink-0 flex-wrap items-center justify-end gap-2">
                    <EditStaffMemberSheet
                      membershipId={s.id}
                      name={name}
                      role={s.role}
                      branchId={s.branch_id}
                      // Include this person's current branch even if it's
                      // since been archived, so editing their role doesn't
                      // silently drop or swap their existing assignment —
                      // an owner who wants to move them off it still can.
                      branches={ctx.branches.filter((b) => b.status === "active" || b.id === s.branch_id)}
                    />
                    {s.username ? <ResetStaffLoginPasswordSheet membershipId={s.id} name={name} /> : null}
                    <form action={removeStaffMember}>
                      <input type="hidden" name="membershipId" value={s.id} />
                      <SubmitButton
                        icon={RemoveMemberIcon}
                        pendingLabel="Removing…"
                        className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
                      >
                        Remove
                      </SubmitButton>
                    </form>
                  </div>
                ) : null}
              </div>
            );
          })}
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
                  className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line py-3"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-bold">{inv.email}</span>
                    <span className="text-[10.5px] text-mute">
                      {inv.role} · {branchName(inv.branch_id)}
                    </span>
                  </div>
                  <span
                    className={`flex-shrink-0 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(inv.status)}`}
                  >
                    {inv.status}
                  </span>
                  <form action={revokeInvitation}>
                    <input type="hidden" name="invitationId" value={inv.id} />
                    <SubmitButton
                      icon={RejectIcon}
                      pendingLabel="Revoking…"
                      className="border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-accent hover:text-accent active:scale-[0.97]"
                    >
                      Revoke
                    </SubmitButton>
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
