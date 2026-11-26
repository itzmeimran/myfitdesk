import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { RECENTLY_EXPIRED_DISPLAY_DAYS, UPCOMING_EXPIRY_WATCH_DAYS } from "@/core/membership/status";
import { getExpiryWatchAutomationSummary } from "@/features/expiry-watch/queries";
import { loadExpiryBoard, type ExpiryBoardMember } from "@/features/expiry-watch/board";
import { ExpiryMemberRow } from "@/features/expiry-watch/components/ExpiryMemberRow";

export default async function ExpiryWatchPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const branch = ctx.currentBranch;

  if (!branch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to show expiry alerts for yet.</div>;
  }

  // The nav link is hidden for trainers and the page refuses a direct URL too.
  if (ctx.role === "trainer") {
    return (
      <div className="px-4 py-10">
        <EmptyState title="Owner or staff only" body="Expiry Watch is visible to an owner or staff member only." />
      </div>
    );
  }

  const supabase = await createClient();
  const [board, automation] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        loadExpiryBoard(
          client,
          ctx.organization.id,
          branch.id,
          branch.timezone,
          RECENTLY_EXPIRED_DISPLAY_DAYS,
          UPCOMING_EXPIRY_WATCH_DAYS,
        ),
        // The banner is an extra: if its lookup fails the lists still show.
        getExpiryWatchAutomationSummary(client, ctx.organization.id).catch(() => null),
      ]),
    "dashboard/expiry-watch",
  );

  const autoOn = Boolean(
    automation?.connected &&
      automation.autoNotificationsEnabled &&
      (automation.expiredReminderEnabled || automation.expiryReminderEnabled),
  );

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-1 px-4 py-5 md:px-8 md:py-8">
      <h1 className="font-display text-[22px] tracking-[-0.02em]">Expiry Watch</h1>

      <div className="mt-3 flex items-start justify-between gap-3 border-b-[1.5px] border-line pb-4">
        <div className="flex min-w-0 items-start gap-2.5">
          <span aria-hidden className={`mt-1.5 inline-block h-2 w-2 flex-shrink-0 ${autoOn ? "bg-positive" : "bg-mute3"}`} />
          <span className="flex flex-col gap-0.5">
            <span className="text-[13px] font-bold">{autoOn ? "Auto WhatsApp is on" : "Auto WhatsApp is off"}</span>
            <span className="text-[11.5px] leading-snug text-mute">
              {autoOn
                ? "Expired members get a message automatically."
                : "Open each prefilled WhatsApp chat with the button below."}
            </span>
          </span>
        </div>
        {ctx.role === "owner" ? (
          <Link
            href="/dashboard/whatsapp?tab=automations"
            className="flex-shrink-0 text-[12px] font-bold text-accent underline-offset-2 hover:underline"
          >
            Change
          </Link>
        ) : null}
      </div>

      <Group title="Today · Expires today" members={board.today} gymName={ctx.organization.name} branchId={branch.id} showDetails={false} emptyText="Nobody expires today." />
      <Group
        title={`Expired · Last ${RECENTLY_EXPIRED_DISPLAY_DAYS} days`}
        members={board.expired}
        gymName={ctx.organization.name}
        branchId={branch.id}
        showDetails
        emptyText="Nobody has lapsed recently."
      />
      <Group
        title={`Expiring · Next ${UPCOMING_EXPIRY_WATCH_DAYS} days`}
        members={board.upcoming}
        gymName={ctx.organization.name}
        branchId={branch.id}
        showDetails
        emptyText="Nothing coming up."
      />
    </div>
  );
}

function Group({
  title,
  members,
  gymName,
  branchId,
  showDetails,
  emptyText,
}: {
  title: string;
  members: ExpiryBoardMember[];
  gymName: string;
  branchId: string;
  showDetails: boolean;
  emptyText: string;
}) {
  return (
    <section className="mt-5 flex flex-col">
      <div className="flex items-center justify-between gap-3 border-b-[1.5px] border-line pb-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">{title}</span>
        <span className="text-[11px] font-bold text-mute">{members.length}</span>
      </div>
      {members.length === 0 ? (
        <p className="py-5 text-center text-[12px] text-mute">{emptyText}</p>
      ) : (
        <div className="flex flex-col divide-y-[1.5px] divide-line">
          {members.map((m) => (
            <div key={m.subscriptionId} id={`expiry-${m.subscriptionId}`} className="scroll-mt-24">
              <ExpiryMemberRow member={m} gymName={gymName} branchId={branchId} showDetails={showDetails} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
