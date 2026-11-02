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
import { todayIsoInTimeZone } from "@/core/membership/status";
import { getSmartAccessState, listStaffEnrollmentIds, listStaffPunchesForDay } from "@/features/smart-access/queries";
import { StaffAttendanceSection } from "@/features/smart-access/components/StaffAttendanceSection";
import { StaffDoorAccessSheet } from "@/features/smart-access/components/StaffDoorAccessSheet";
import { revokeInvitation, setTeamAccessStatus } from "./actions";
import { EditStaffMemberSheet } from "./EditStaffMemberSheet";
import { ResetStaffLoginPasswordSheet } from "./ResetStaffLoginPasswordSheet";
import { AddTeamMemberSheet } from "./AddTeamMemberSheet";
import { ResendTeamInvitationForm } from "./ResendTeamInvitationForm";
import { PageHeader } from "@/components/PageHeader";
import { SubmitButton } from "@/components/SubmitButton";
import { RefreshIcon, RejectIcon } from "@/core/ui/icons";
import { displayName, realName } from "@/core/text/display-name";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import styles from "./staff.module.css";

const LINK_CLASS =
  "min-w-0 wrap-anywhere text-mute underline-offset-4 transition-colors hover:text-ink hover:underline focus-visible:text-ink focus-visible:underline";

/** Section title with the design's ink rule underneath. */
function SectionTitle({ title, count }: { title: string; count?: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-2.5 border-b border-ink pb-4">
      <h2 className="font-display text-[18px] tracking-[-0.01em] md:text-[20px]">{title}</h2>
      {count !== undefined ? <span className="text-[13px] text-mute2">{count}</span> : null}
    </div>
  );
}

const DOT_CLASS = {
  active: "bg-positive",
  invite_pending: "bg-accent",
  disabled: "bg-mute3",
} as const;

const STATUS_LABEL = {
  active: "Active",
  invite_pending: "Pending",
  disabled: "Disabled",
} as const;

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
  const [allDirectory, allStaff, allInvitations] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listStaffDirectory(client, ctx.organization.id),
        isOwner ? listStaffMemberships(client, ctx.organization.id) : Promise.resolve([]),
        isOwner ? listPendingInvitations(client, ctx.organization.id) : Promise.resolve([]),
      ]),
    "dashboard/staff",
  );

  // The list follows the branch selected in the header: that branch's staff
  // and trainers, plus owners (who belong to every branch). A person with no
  // branch at all (legacy rows) stays visible rather than vanishing.
  const currentBranchId = ctx.currentBranch?.id ?? null;
  const inSelectedBranch = (person: { role: string; branch_id: string | null }) =>
    !currentBranchId || person.role === "owner" || person.branch_id === null || person.branch_id === currentBranchId;
  const directory = allDirectory.filter(inSelectedBranch);
  const staff = allStaff.filter(inSelectedBranch);
  const invitations = allInvitations.filter(inSelectedBranch);

  // Smart Access (eSSL): staff enrollment IDs and the day's punches. Both are
  // RLS-scoped, so a non-owner only ever gets their own punches.
  const smartAccess = await getSmartAccessState(supabase, ctx.organization.id);
  const staffTimeZone = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;
  const staffTodayIso = todayIsoInTimeZone(staffTimeZone);
  const [staffEnrollmentIds, todayPunches] = smartAccess.active
    ? await Promise.all([
        isOwner ? listStaffEnrollmentIds(supabase, ctx.organization.id) : Promise.resolve(new Map<string, string>()),
        listStaffPunchesForDay(supabase, ctx.organization.id, staffTodayIso, staffTimeZone),
      ])
    : [new Map<string, string>(), []];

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
        phone_e164: s.phone_e164,
        access_status: s.access_status,
        can_record_payments: s.can_record_payments,
        can_edit_payments: s.can_edit_payments,
        can_void_payments: s.can_void_payments,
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
        phone_e164: null as string | null,
        access_status: "active" as const,
        can_record_payments: false,
        can_edit_payments: false,
        can_void_payments: false,
      }));

  const branchName = (branchId: string | null) =>
    branchId ? (ctx.branches.find((b) => b.id === branchId)?.name ?? "Unknown branch") : "All branches";

  const roleCounts = { owner: 0, staff: 0, trainer: 0 } as Record<string, number>;
  for (const s of directory) roleCounts[s.role] = (roleCounts[s.role] ?? 0) + 1;
  const accessCounts = people.reduce(
    (counts, person) => ({ ...counts, [person.access_status]: counts[person.access_status] + 1 }),
    { active: 0, invite_pending: 0, disabled: 0 },
  );

  // WhatsApp invitations are pending memberships; email invitations live
  // separately. Show both in the pending section, with one consistent count.
  const pendingPeople = people.filter((person) => person.access_status === "invite_pending");
  const currentPeople = people.filter((person) => person.access_status !== "invite_pending");
  const pendingInvitationCount = pendingPeople.length + invitations.length;
  accessCounts.invite_pending = pendingInvitationCount;

  const renderPerson = (s: (typeof people)[number]) => {
    // A non-owner's rows carry no email now (M-15), and
    // displayName's fallbacks assume one — with nothing to work
    // from it returns "there", which is not a person's name. So
    // prefer the real name, fall back to the email-derived form
    // only when there IS an email, and say "Unnamed" otherwise.
    const name =
      realName({ firstName: s.first_name, lastName: s.last_name }) ??
      (s.email ? displayName({ firstName: null, lastName: null, email: s.email }) : "Unnamed");
    const showEmail = s.email && !s.email.endsWith("@staff.myfitdesk.internal") && name !== s.email;
    const disabled = s.access_status === "disabled";
    const canManage = isOwner && s.user_id !== ctx.userId;
    return (
      <div
        key={s.id}
        className="flex min-w-0 flex-col gap-3 border-b border-line py-5 md:flex-row md:items-center md:gap-4"
      >
        <div className={`flex min-w-0 flex-1 items-center gap-4 transition-opacity ${disabled ? "opacity-60" : ""}`}>
          <div
            aria-hidden
            className="flex h-10 w-10 flex-shrink-0 items-center justify-center bg-sand font-display text-[15px]"
          >
            {name.charAt(0).toUpperCase()}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="wrap-anywhere text-[16px] font-bold">{name}</span>
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-mute">{s.role}</span>
            </div>
            <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[13.5px] text-mute">
              <span className="min-w-0 wrap-anywhere">{branchName(s.branch_id)}</span>
              {s.phone_e164 ? (
                <a href={`tel:${s.phone_e164}`} className={`whitespace-nowrap ${LINK_CLASS}`}>
                  {formatE164ForDisplay(s.phone_e164)}
                </a>
              ) : null}
              {showEmail ? (
                <a href={`mailto:${s.email}`} className={LINK_CLASS}>
                  {s.email}
                </a>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 md:flex-shrink-0 md:justify-end">
          <span
            className={`flex items-center gap-[7px] text-[13px] ${disabled ? "text-mute2" : "text-ink"}`}
          >
            <span aria-hidden className={`h-[7px] w-[7px] rounded-full ${DOT_CLASS[s.access_status]}`} />
            {STATUS_LABEL[s.access_status]}
          </span>
          {canManage || (isOwner && smartAccess.active) ? (
            <div className={styles.actions}>
              {isOwner && smartAccess.active ? <StaffDoorAccessSheet membershipId={s.id} name={name} /> : null}
              {canManage ? (
                <>
              <EditStaffMemberSheet
                membershipId={s.id}
                name={name}
                firstName={s.first_name ?? ""}
                lastName={s.last_name ?? ""}
                phone={s.phone_e164 ?? ""}
                invitePending={s.access_status === "invite_pending"}
                role={s.role}
                branchId={s.branch_id}
                canRecordPayments={s.can_record_payments}
                canEditPayments={s.can_edit_payments}
                canVoidPayments={s.can_void_payments}
                // Include this person's current branch even if it's
                // since been archived, so editing their role doesn't
                // silently drop or swap their existing assignment —
                // an owner who wants to move them off it still can.
                branches={ctx.branches.filter((b) => b.status === "active" || b.id === s.branch_id)}
                enrollment={smartAccess.active ? { enrollmentId: staffEnrollmentIds.get(s.id) ?? null } : null}
              />
              {s.username ? <ResetStaffLoginPasswordSheet membershipId={s.id} name={name} /> : null}
              {s.access_status === "invite_pending" ? (
                <ResendTeamInvitationForm membershipId={s.id} />
              ) : null}
              <form action={setTeamAccessStatus}>
                <input type="hidden" name="membershipId" value={s.id} />
                <input type="hidden" name="status" value={disabled ? "active" : "disabled"} />
                <SubmitButton
                  variant={disabled ? "secondary" : "danger"}
                  size="sm"
                  icon={disabled ? RefreshIcon : RejectIcon}
                  ariaLabel={disabled ? "Reactivate access" : "Disable access"}
                  pendingLabel="Updating…"
                >
                  {disabled ? "Reactivate" : "Disable"}
                </SubmitButton>
              </form>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    );
  };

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
    <div className="mx-auto flex w-full min-w-0 flex-col gap-9 px-4 py-5 md:gap-12 md:px-8 md:py-8">
      <PageHeader
        eyebrow="Administration"
        title="Team Access"
        subtitle={
          ctx.currentBranch
            ? `Owners and the team at ${ctx.currentBranch.name}. Switch branch to see another team.`
            : "Who can access this gym, what they can do, and where."
        }
        actions={
          isOwner ? (
            <AddTeamMemberSheet
              branch={
                ctx.currentBranch && ctx.currentBranch.status === "active"
                  ? { id: ctx.currentBranch.id, name: ctx.currentBranch.name }
                  : null
              }
            />
          ) : null
        }
      />

      <div className="-mt-3 flex flex-wrap gap-x-10 gap-y-3">
        {(
          [
            ["Active", accessCounts.active],
            ["Pending", accessCounts.invite_pending],
            ["Disabled", accessCounts.disabled],
          ] as const
        ).map(([label, count]) => (
          <div key={label} className="flex items-baseline gap-2">
            <span className="font-display text-[26px] leading-none tracking-[-0.02em] md:text-[28px]">{count}</span>
            <span className="text-[13.5px] text-mute">{label}</span>
          </div>
        ))}
      </div>

      <section className="flex flex-col">
        <SectionTitle title="Roles" />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-x-8">
          {ROLE_INFO.map((r) => (
            <div key={r.role} className="flex flex-col gap-2.5 border-b border-line py-5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[16px] font-bold">{r.name}</span>
                <span className="text-[13px] text-mute2">
                  {roleCounts[r.role] ?? 0} {roleCounts[r.role] === 1 ? "person" : "people"}
                </span>
              </div>
              <p className="text-[13.5px] leading-relaxed text-mute [text-wrap:pretty]">{r.scope}</p>
              <div className="flex flex-wrap gap-1.5">
                {r.perms.map((p) => (
                  <span key={p} className="bg-sand px-2 py-1 text-[12px] font-medium">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col">
        <SectionTitle title="People" count={currentPeople.length} />

        <div className="flex flex-col">
          {currentPeople.map(renderPerson)}
        </div>
      </section>

      {smartAccess.active ? (
        <StaffAttendanceSection
          todayIso={staffTodayIso}
          timeZone={staffTimeZone}
          people={currentPeople.map((person) => ({
            id: person.id,
            name:
              realName({ firstName: person.first_name, lastName: person.last_name }) ??
              (person.email ? displayName({ firstName: null, lastName: null, email: person.email }) : "Unnamed"),
            role: person.role,
            isSelf: person.user_id === ctx.userId,
          }))}
          initial={todayPunches}
          weekStart={ctx.organization.week_start}
          isOwner={isOwner}
        />
      ) : null}

      {isOwner ? (
        <section className="flex flex-col">
          <SectionTitle title="Pending invitations" count={pendingInvitationCount} />

          {pendingInvitationCount > 0 ? (
            <div className="flex flex-col">
              {pendingPeople.map(renderPerson)}
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  className="flex min-w-0 flex-col gap-3 border-b border-line py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="wrap-anywhere text-[16px] font-bold">{inv.email}</span>
                    <span className="wrap-anywhere text-[13.5px] text-mute">
                      <span className="text-[11px] font-medium uppercase tracking-[0.08em]">{inv.role}</span> ·{" "}
                      {branchName(inv.branch_id)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 sm:justify-end">
                    <span className="flex items-center gap-[7px] text-[13px] capitalize">
                      <span aria-hidden className="h-[7px] w-[7px] rounded-full bg-accent" />
                      {inv.status}
                    </span>
                    <div className={styles.actions}>
                      <form action={revokeInvitation}>
                        <input type="hidden" name="invitationId" value={inv.id} />
                        <SubmitButton variant="danger" size="sm" icon={RejectIcon} pendingLabel="Revoking…">
                          Revoke
                        </SubmitButton>
                      </form>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-[14px] text-mute2">No pending invitations.</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
