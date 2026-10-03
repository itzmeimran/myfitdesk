import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { buildActivityPage } from "@/features/notifications/build-activity-page";
import { getExpiringSoon, getRevenueSummary, EMPTY_REVENUE } from "@/features/dashboard/queries";
import { canHandlePayments } from "@/core/auth/permissions";
import { listPendingConfirmationPayments } from "@/features/payments/queries";
import { getExpiryWatchAutomationSummary } from "@/features/expiry-watch/queries";
import { getWhatsAppCreditRate } from "@/features/whatsapp/credits";
import { SendReminderButton } from "@/features/expiry-watch/components/SendReminderButton";
import { markAllNotificationsRead } from "@/features/notifications/actions";
import { countUnreadNotifications } from "@/features/notifications/queries";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { formatMinor } from "@/core/money/format";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmIcon, ReceiptIcon, WarningIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";
import { NotificationsFeed } from "@/features/notifications/components/NotificationsFeed";
import { NeedsAttentionRow } from "@/features/notifications/components/NeedsAttentionRow";

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const supabase = await createClient();
  const branchId = ctx.currentBranch?.id ?? null;
  const tz = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;
  const canSeePayments = canHandlePayments(ctx.role) && ctx.preferences.bellShowPendingPayments;
  // Sending a reminder from this page is a real, credit-spending WhatsApp
  // API call (features/expiry-watch/actions.ts), same rule this app already
  // enforces on the Expiry Watch page itself: never available to a trainer.
  const canSendReminders = ctx.role !== "trainer";

  const [activityPage, expiring, pendingPayments, revenue, unreadCount] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        buildActivityPage(client, ctx.organization.id, { role: ctx.role, userId: ctx.userId }, branchId, tz, null),
        ctx.preferences.bellShowExpiring ? getExpiringSoon(client, ctx.organization.id, branchId, tz) : Promise.resolve([]),
        canSeePayments
          ? listPendingConfirmationPayments(client, ctx.organization.id, branchId ?? "")
          : Promise.resolve([]),
        canSeePayments
          ? getRevenueSummary(client, ctx.organization.id, branchId, tz)
          : Promise.resolve(EMPTY_REVENUE),
        // The org-wide count (same one the header bell shows), not just what's
        // unread on this page's first 20 rows — a "Mark all read" button that
        // hides itself just because the newest page happens to be all-read
        // would leave older unread history with no way to clear it.
        countUnreadNotifications(client, ctx.organization.id),
      ]),
    "dashboard/notifications",
  );

  // Whether the paid "Send" button below could actually succeed right now —
  // same gate Expiry Watch itself uses (features/expiry-watch/page.tsx).
  // Skipped entirely when nobody here has a phone on file or reminders
  // aren't available to this role, so this page doesn't pay for two extra
  // WhatsApp queries on every load for nothing.
  const canOfferReminders = canSendReminders && expiring.some((m) => m.phone);
  const [automation, utilityRate] = canOfferReminders
    ? await withTransientRetry(
        supabase,
        (client) =>
          Promise.all([
            getExpiryWatchAutomationSummary(client, ctx.organization.id),
            getWhatsAppCreditRate(client, "utility"),
          ]),
        "dashboard/notifications: automation",
      )
    : [null, 0];
  const apiSendAvailable = Boolean(automation?.connected) && (automation?.creditBalance ?? 0) >= utilityRate;

  const branchSuffix = branchId ? `?branch=${branchId}` : "";
  const branchParamSeparator = branchId ? "&" : "?";
  const needsAttentionCount = expiring.length + (canSeePayments ? revenue.pendingCount : 0);

  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8">
      {/* Refreshes the list itself while this page is open — the header
          badge already updates live via UnreadNotificationsProvider, this
          covers the actual feed content (new rows appearing, read state
          catching up if another tab marked one read). NotificationsFeed
          resyncs its own pagination to whatever this produces (see its own
          fingerprint comment) rather than losing "Load more" progress. */}
      <RealtimeRefresher table="notifications" filter={`organization_id=eq.${ctx.organization.id}`} />
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-2xl tracking-[-0.025em]">Notifications</h1>
        {unreadCount > 0 ? (
          <form action={markAllNotificationsRead}>
            <SubmitButton
              icon={ConfirmIcon}
              pendingLabel="Marking…"
              className="border-[1.5px] border-ink px-3 py-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink hover:bg-ink hover:text-hi"
            >
              Mark all read
            </SubmitButton>
          </form>
        ) : null}
      </div>

      {needsAttentionCount > 0 ? (
        <div className="flex flex-col gap-2.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">Needs attention</span>
          <div className="border-[1.5px] border-line bg-paper">
            {expiring.map((m) => (
              <NeedsAttentionRow
                key={m.subscriptionId}
                href={`/dashboard/members/${m.memberId}${branchSuffix}`}
                ariaLabel={`View ${m.name || "member"}`}
                action={
                  m.phone && canSendReminders && apiSendAvailable ? (
                    <SendReminderButton
                      memberId={m.memberId}
                      subscriptionId={m.subscriptionId}
                      kind="expiring"
                      initialSent={false}
                    />
                  ) : undefined
                }
              >
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-accent/10 text-accent">
                  <WarningIcon size={ICON_SIZE.nav} aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13.5px] font-bold tracking-[-0.005em]">
                    {m.name} — membership expiring
                  </span>
                  <span className="truncate text-[11px] text-mute">
                    {m.plan} · ends {new Date(m.endsOn).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })}
                  </span>
                </span>
                <span className="whitespace-nowrap bg-accent/8 px-1.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] text-accent">
                  {m.daysLeft === 0 ? "today" : `${m.daysLeft}d`}
                </span>
              </NeedsAttentionRow>
            ))}

            {canSeePayments &&
              pendingPayments.map((p) => (
                <NeedsAttentionRow
                  key={p.id}
                  href={`/dashboard/members/${p.memberId}${branchSuffix}${branchParamSeparator}openPayment=${p.id}`}
                  ariaLabel={`Review ${p.memberName}'s pending payment`}
                >
                  <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-accent/10 text-accent">
                    <ReceiptIcon size={ICON_SIZE.nav} aria-hidden />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13.5px] font-bold tracking-[-0.005em]">
                      {p.memberName} — payment due confirmation
                    </span>
                    <span className="truncate text-[11px] text-mute">{p.method.replace("_", " ")}</span>
                  </span>
                  <span className="text-[13px] font-bold tabular-nums">
                    {formatMinor(p.amountMinor, p.currency)}
                  </span>
                </NeedsAttentionRow>
              ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">Activity</span>
        <NotificationsFeed
          initialItems={activityPage.items}
          initialCursor={activityPage.nextCursor}
          branchId={branchId}
        />
      </div>
    </div>
  );
}
