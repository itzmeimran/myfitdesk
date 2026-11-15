import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { getTodayAttendanceSummary } from "@/features/dashboard/queries";
import { getAttendanceMemberDetails } from "@/features/dashboard/attendance-details";
import { AttendanceView } from "@/features/dashboard/components/AttendanceView";
import { PageHeader } from "@/components/PageHeader";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ branch?: string | string[] }> }) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  if (!ctx.currentBranch || ctx.role !== "owner") redirect("/dashboard");
  const branch = ctx.currentBranch;
  const branchSuffix = `?branch=${encodeURIComponent(branch.id)}`;
  const timeZone = branch.timezone ?? ctx.organization.default_timezone;
  const client = await createClient();
  const summary = await getTodayAttendanceSummary(client, ctx.organization.id, branch.id, timeZone);
  if (!summary) redirect(`/dashboard${branchSuffix}`);
  const members = await getAttendanceMemberDetails(client, ctx.organization.id, branch.id, summary.arrivals.map((arrival) => arrival.memberId), todayIsoInTimeZone(timeZone));
  return <div data-attendance-page className="flex w-full min-w-0 flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
    <PageHeader eyebrow="Overview" title="Attendance" subtitle={`${branch.name} · Today · Times in IST`}
      actions={<Link href={`/dashboard${branchSuffix}`} className="border border-line px-4 py-2.5 text-xs font-bold transition-colors hover:bg-sand/60">← Back to overview</Link>} />
    <AttendanceView summary={summary} members={members} branchSuffix={branchSuffix} timeZone={timeZone} />
    <RealtimeRefresher subscriptions={[
      { table: "member_attendance_events", filter: `recorded_branch_id=eq.${branch.id}` },
      { table: "member_subscriptions", filter: `branch_id=eq.${branch.id}` },
      { table: "members", filter: `organization_id=eq.${ctx.organization.id}` },
    ]} />
  </div>;
}
