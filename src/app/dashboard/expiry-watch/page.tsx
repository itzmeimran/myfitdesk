import Link from "next/link";
import { EmptyState } from "@/components/EmptyState";
import { Avatar } from "@/components/Avatar";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { RECENTLY_EXPIRED_DISPLAY_DAYS, UPCOMING_EXPIRY_WATCH_DAYS } from "@/core/membership/status";
import {
  listExpiryWatchMembers,
  getExpiryWatchAutomationSummary,
  type ExpiryWatchMember,
} from "@/features/expiry-watch/queries";
import {
  relativeDayLabel,
  buildExpiryWatchWhatsAppLink,
  buildExpiredMessage,
  buildExpiringMessage,
} from "@/features/expiry-watch/message";
import { SendReminderButton } from "@/features/expiry-watch/components/SendReminderButton";
import { getWhatsAppCreditRate } from "@/features/whatsapp/credits";
import { ReminderTracker } from "@/features/expiry-watch/components/ReminderTracker";
import { loadReminderDashboard } from "@/features/expiry-watch/web-tracking";
import { WhatsAppIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export default async function ExpiryWatchPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to show expiry alerts for yet.</div>;
  }

  // trainer-roles audit #7: the nav link is already hidden for trainer
  // (roles: ["owner", "staff"] in nav-items.ts) and sendExpiryWatchReminder
  // already refuses them server-side — this is the direct-URL case, for
  // consistency with every other role-restricted page in this app.
  if (ctx.role === "trainer") {
    return (
      <div className="px-4 py-10">
        <EmptyState title="Owner or staff only" body="Expiry Watch is visible to an owner or staff member only." />
      </div>
    );
  }

  // The daily reminder tracker (migration 0117). A deployment that has not
  // applied it yet gets an error here and falls back to the lists below, which
  // read only older tables, so Expiry Watch never goes blank.
  const tracked = await loadReminderDashboard(ctx.currentBranch.id, "today", "", "all", 0);
  if (tracked.error === null) {
    return (
      <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[22px] tracking-[-0.02em]">Expiry Watch</h1>
          <p className="text-[12px] text-mute">
            Daily renewal reminders for {ctx.currentBranch.name}. Each reminder day is tracked on its own, so contacting
            a member today never hides tomorrow&apos;s reminder.
          </p>
        </div>

        <AutomationCard ctx={ctx} automation={tracked.automation} />

        <ReminderTracker
          branchId={ctx.currentBranch.id}
          gymName={ctx.organization.name}
          role={ctx.role === "owner" ? "owner" : "staff"}
          userId={ctx.userId}
          initial={tracked}
        />
      </div>
    );
  }

  const supabase = await createClient();
  const [{ recentlyExpired, expiringSoon }, automation, utilityRate] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        listExpiryWatchMembers(
          client,
          ctx.organization.id,
          ctx.currentBranch!.id,
          ctx.currentBranch!.timezone,
          RECENTLY_EXPIRED_DISPLAY_DAYS,
          UPCOMING_EXPIRY_WATCH_DAYS,
        ),
        getExpiryWatchAutomationSummary(client, ctx.organization.id),
        getWhatsAppCreditRate(client, "utility"),
      ]),
    "dashboard/expiry-watch",
  );

  // Whether the paid, real-API "Send" button next to each member could
  // actually succeed right now -- distinct from the always-available wa.me
  // deep link beside it, which never costs a credit and never depends on a
  // sender being configured. Spec requirement: don't show a control that
  // implies automated messaging will work when the credit balance is zero.
  const apiSendAvailable = automation.connected && automation.creditBalance >= utilityRate;

  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-[22px] tracking-[-0.02em]">Expiry Watch</h1>
        <p className="text-[12px] text-mute">
          Members on {ctx.currentBranch.name} who lapsed in the last {RECENTLY_EXPIRED_DISPLAY_DAYS} days without
          renewing, or whose membership ends within the next {UPCOMING_EXPIRY_WATCH_DAYS}.
        </p>
      </div>

      <AutomationCard ctx={ctx} automation={automation} />

      <Section
        title={`Recently expired (last ${RECENTLY_EXPIRED_DISPLAY_DAYS} days)`}
        emptyText="Nobody has lapsed recently."
        members={recentlyExpired}
        gymName={ctx.organization.name}
        kind="expired"
        apiSendAvailable={apiSendAvailable}
        branchId={ctx.currentBranch.id}
      />

      <Section
        title={`Expiring soon (next ${UPCOMING_EXPIRY_WATCH_DAYS} days)`}
        emptyText="Nothing coming up."
        members={expiringSoon}
        gymName={ctx.organization.name}
        kind="expiring"
        apiSendAvailable={apiSendAvailable}
        branchId={ctx.currentBranch.id}
      />
    </div>
  );
}

function AutomationCard({
  ctx,
  automation,
}: {
  ctx: Awaited<ReturnType<typeof getSessionContext>>;
  automation: Awaited<ReturnType<typeof getExpiryWatchAutomationSummary>>;
}) {
  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Automatic WhatsApp</span>

      {!automation.connected ? (
        <p className="text-[12px] leading-relaxed text-mute">
          WhatsApp sending isn&apos;t set up for this deployment yet, so these messages have to be sent by hand
          below.
        </p>
      ) : ctx.role === "owner" ? (
        <>
          <p className="text-[12px] text-mute">
            Automatic expired-member messages are currently{" "}
            <span className="font-bold text-ink">{automation.expiredReminderEnabled ? "on" : "off"}</span>.{" "}
            <Link href="/dashboard/whatsapp?tab=automations" className="font-bold text-ink underline underline-offset-2">
              Change in WhatsApp → Automations
            </Link>
            .
          </p>
          {!automation.autoNotificationsEnabled ? (
            <p className="text-[11px] text-mute">
              Turn on &ldquo;Send WhatsApp automatically&rdquo; in{" "}
              <Link href="/dashboard/whatsapp" className="font-bold text-ink underline underline-offset-2">
                WhatsApp settings
              </Link>{" "}
              first.
            </p>
          ) : (
            <p className="text-[11px] leading-relaxed text-mute">
              {automation.expiryReminderEnabled ? (
                <>
                  Members expiring soon already get an automatic reminder {automation.expiryReminderDays} day
                  {automation.expiryReminderDays === 1 ? "" : "s"} before their date.
                </>
              ) : (
                <>
                  Turn on expiry reminders in{" "}
                  <Link href="/dashboard/whatsapp" className="font-bold text-ink underline underline-offset-2">
                    WhatsApp settings
                  </Link>{" "}
                  to message members expiring soon automatically too.
                </>
              )}{" "}
              Balance: {automation.creditBalance} credit{automation.creditBalance === 1 ? "" : "s"}.
            </p>
          )}
        </>
      ) : (
        <p className="text-[12px] text-mute">
          Automatic expired-member messages are currently{" "}
          <span className="font-bold text-ink">{automation.expiredReminderEnabled ? "on" : "off"}</span>. Only the
          gym owner can change this.
        </p>
      )}
    </div>
  );
}

function Section({
  title,
  emptyText,
  members,
  gymName,
  kind,
  apiSendAvailable,
  branchId,
}: {
  title: string;
  emptyText: string;
  members: ExpiryWatchMember[];
  gymName: string;
  kind: "expired" | "expiring";
  apiSendAvailable: boolean;
  branchId: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">{title}</span>
        <span className="text-[11px] font-bold text-mute">{members.length}</span>
      </div>

      {members.length === 0 ? (
        <p className="border-[1.5px] border-line px-3 py-6 text-center text-[12px] text-mute">{emptyText}</p>
      ) : (
        <div className="flex flex-col divide-y-[1.5px] divide-line border-[1.5px] border-line">
          {members.map((m) => (
            <MemberRow
              key={m.memberId}
              member={m}
              gymName={gymName}
              kind={kind}
              apiSendAvailable={apiSendAvailable}
              branchId={branchId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function MemberRow({
  member,
  gymName,
  kind,
  apiSendAvailable,
  branchId,
}: {
  member: ExpiryWatchMember;
  gymName: string;
  kind: "expired" | "expiring";
  apiSendAvailable: boolean;
  branchId: string;
}) {
  const endDateLabel = formatIsoDateForDisplay(member.endDate);
  const message =
    kind === "expired"
      ? buildExpiredMessage(member.name || "there", gymName, endDateLabel)
      : buildExpiringMessage(member.name || "there", gymName, endDateLabel, member.daysFromToday);

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-3">
      {/* The avatar and details open the member's profile — a lapsed member is
          usually a renewal waiting to happen, and this is where you start it. */}
      <Link
        href={`/dashboard/members/${member.memberId}?branch=${branchId}`}
        aria-label={`Open ${member.name || "member"}'s profile`}
        className="group flex min-w-0 flex-1 basis-40 items-center gap-3 transition-colors hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      >
        <Avatar url={member.avatarUrl} name={member.name || "Unnamed member"} size={36} preview={false} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[13px] font-bold group-hover:underline group-hover:underline-offset-2">
            {member.name || "Unnamed member"}
          </span>
          <span className="text-[11px] text-mute">
            {member.planName ?? "No plan"} · {endDateLabel} · {relativeDayLabel(member.daysFromToday)}
          </span>
        </span>
      </Link>

      {member.phone ? (
        <span className="flex flex-shrink-0 items-center gap-1.5">
          {member.whatsAppSent || apiSendAvailable ? (
            <SendReminderButton
              memberId={member.memberId}
              subscriptionId={member.subscriptionId}
              kind={kind}
              initialSent={member.whatsAppSent}
            />
          ) : (
            <span
              title="Not enough WhatsApp credits to send this automatically — use the WhatsApp icon to message manually instead."
              className="flex flex-shrink-0 items-center gap-1.5 border-[1.5px] border-line px-3 py-2 text-[11px] font-bold text-mute3"
            >
              No credits
            </span>
          )}
          <a
            href={buildExpiryWatchWhatsAppLink(member.phone, message)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open in WhatsApp"
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center border-[1.5px] border-line text-mute transition-colors hover:border-ink hover:text-ink"
          >
            <WhatsAppIcon size={ICON_SIZE.button} aria-hidden />
          </a>
        </span>
      ) : (
        <span className="flex-shrink-0 text-[10.5px] text-mute">No phone</span>
      )}
    </div>
  );
}
