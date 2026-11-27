import { notFound } from "next/navigation";
import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { pickCurrentTerm, todayIsoInTimeZone } from "@/core/membership/status";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BackIcon } from "@/core/ui/icons";
import { getMemberById } from "@/features/members/queries";
import { EnrollmentFlow } from "@/features/smart-access/components/EnrollmentFlow";
import { CREDENTIAL_KEYS } from "@/features/smart-access/enrollment-panel";
import { getMemberEnrollmentPanel, getSmartAccessState } from "@/features/smart-access/queries";
import { listSubscriptionsForMember } from "@/features/subscriptions/queries";

/**
 * Enroll a member's face, fingerprint and RFID card on the gym's door device. Reached from the
 * Add member success screen and from Edit member, so a member who already has something enrolled
 * sees it here and can enroll it again.
 */
export default async function EnrollMemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ memberId: string }>;
  searchParams: Promise<{ branch?: string; device?: string; credential?: string }>;
}) {
  const { memberId } = await params;
  const query = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(query));
  if (!ctx.currentBranch) notFound();

  // One round trip's worth of waiting, not four in a row: none of these needs another's result.
  // The panel and memberships are RLS-scoped, so for a member who doesn't exist (or a gym without
  // Smart Access) they simply come back empty and the checks below still decide what to show.
  const supabase = await createClient();
  const [member, smartAccess, panel, subscriptions] = await withTransientRetry(
    supabase,
    (client) => Promise.all([
      getMemberById(client, ctx.organization.id, memberId),
      getSmartAccessState(client, ctx.organization.id),
      getMemberEnrollmentPanel(client, memberId),
      listSubscriptionsForMember(client, ctx.organization.id, memberId),
    ]),
    "dashboard/members/[memberId]/enroll",
  );
  if (!member) notFound();

  const branchSuffix = `?branch=${ctx.currentBranch.id}`;
  const memberName = `${member.first_name} ${member.last_name ?? ""}`.trim();

  if (!smartAccess.active) {
    return (
      <div className="px-4 py-10">
        <EmptyState title="Smart Access isn't active" body="Device enrollment is part of Smart Access. Ask MyFitDesk to turn it on for this gym." />
      </div>
    );
  }

  const todayIso = todayIsoInTimeZone(ctx.currentBranch.timezone);
  const hasMembership = pickCurrentTerm(subscriptions, todayIso) !== null;
  const initialDeviceId = panel.devices.find((device) => device.id === query.device)?.id;
  const initialCredential = initialDeviceId ? CREDENTIAL_KEYS.find((key) => key === query.credential) : undefined;

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8">
      <div>
        <Link
          href={`/dashboard/members/${member.id}${branchSuffix}`}
          className="flex w-fit items-center gap-2 text-[11px] font-bold text-accent transition-colors hover:text-ink"
        >
          <BackIcon size={ICON_SIZE.button} aria-hidden />
          {memberName}
        </Link>
      </div>
      <div className="mx-auto flex w-full max-w-[860px] flex-col gap-1">
        <h1 className="font-display text-xl tracking-[-0.02em]">Enroll {member.first_name}</h1>
        <p className="text-[12px] text-mute">Set up face, fingerprint or RFID card on the door device.</p>
      </div>
      <EnrollmentFlow
        key={`${member.id}:${initialDeviceId ?? ""}:${initialCredential ?? ""}`}
        memberId={member.id}
        memberName={memberName}
        memberCode={member.member_code}
        initial={panel}
        initialDeviceId={initialDeviceId}
        initialCredential={initialCredential}
        canAct={ctx.role !== "trainer"}
        timeZone={ctx.currentBranch.timezone}
        branchSuffix={branchSuffix}
        hasMembership={hasMembership}
      />
    </div>
  );
}
