import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { realName } from "@/core/text/display-name";
import { listAuditLogEntries } from "@/features/audit-log/queries";
import { listStaffDirectory } from "@/features/staff/queries";
import { AuditLogList } from "@/features/audit-log/components/AuditLogList";
import { PageHeader } from "@/components/PageHeader";

/**
 * The owner-facing half of audit finding H-9: the trail migration 0042
 * built (a trigger on payments/member_subscriptions/membership_plans/
 * staff_memberships, readable only via `audit_log_select_owner`) had no
 * screen reading it — an owner could confirm it existed via the SQL
 * Editor, but nothing in the app itself surfaced it.
 *
 * Owner-only, matching every other screen with money or personnel
 * visibility (billing, financial reports, the Roles screen's contact
 * details) — RLS already enforces this; the check here is presentation,
 * same relationship as everywhere else in this app.
 */
export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (ctx.role !== "owner") {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute md:px-8">
        Only an owner can see the activity trail.
      </div>
    );
  }

  const supabase = await createClient();
  const [page, directory] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listAuditLogEntries(client, ctx.organization.id),
        listStaffDirectory(client, ctx.organization.id),
      ]),
    "dashboard/audit-log",
  );

  const actorNames: Record<string, string> = {};
  for (const person of directory) {
    const name = realName({ firstName: person.first_name, lastName: person.last_name });
    if (name) actorNames[person.user_id] = name;
  }

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:gap-7 md:px-8 md:py-9">
      <PageHeader
        eyebrow="Administration"
        title="Activity log"
        subtitle="Review important changes across payments, memberships, plans and your team. Open any event to see exactly what changed."
      />
      <AuditLogList initialEntries={page.entries} initialCursor={page.nextCursor} actorNames={actorNames} />
    </div>
  );
}
