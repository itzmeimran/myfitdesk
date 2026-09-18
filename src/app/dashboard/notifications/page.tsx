import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listNotifications } from "@/features/notifications/queries";
import { visibleNotifications } from "@/features/notifications/visibility";
import type { NotificationType } from "@/features/notifications/create-notification";
import { getExpiringSoon, getRevenueSummary, EMPTY_REVENUE } from "@/features/dashboard/queries";
import { canHandlePayments } from "@/core/auth/permissions";
import { listPendingConfirmationPayments } from "@/features/payments/queries";
import { markAllNotificationsRead } from "@/features/notifications/actions";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { formatMinor } from "@/core/money/format";
import { SubmitButton } from "@/components/SubmitButton";
import {
  ConfirmIcon,
  NotificationsIcon,
  AddMemberIcon,
  MembersIcon,
  PlansIcon,
  ReceiptIcon,
  RestoreIcon,
  BranchesIcon,
  ImportIcon,
  WarningIcon,
  NextPageIcon,
  type IconType,
} from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";
import { NotificationsList, type NotificationItem } from "@/features/notifications/components/NotificationsList";

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "2026-09-08" in the branch's own timezone — the day-group key, same
 * convention `dashboard/payments/page.tsx` uses. */
function dayKeyInZone(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

/** "MONDAY, 8 SEPTEMBER" — the day heading, in the branch's own zone. */
function dayLabelInZone(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  })
    .format(new Date(instant))
    .toUpperCase();
}

const NOTIFICATION_ICONS: Record<NotificationType, IconType> = {
  member_added: AddMemberIcon,
  member_transferred: MembersIcon,
  plan_changed: PlansIcon,
  payment_received: ReceiptIcon,
  payment_refunded: RestoreIcon,
  branch_added: BranchesIcon,
  csv_import_completed: ImportIcon,
};

function iconFor(type: string): IconType {
  return NOTIFICATION_ICONS[type as NotificationType] ?? NotificationsIcon;
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const supabase = await createClient();
  const branchId = ctx.currentBranch?.id ?? null;
  const tz = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;
  const canSeePayments = canHandlePayments(ctx.role);

  const [activity, expiring, pendingPayments, revenue] = await Promise.all([
    listNotifications(supabase, ctx.organization.id, ctx.userId, branchId),
    getExpiringSoon(supabase, ctx.organization.id, branchId, tz),
    canSeePayments
      ? listPendingConfirmationPayments(supabase, ctx.organization.id, branchId ?? "")
      : Promise.resolve([]),
    canSeePayments
      ? getRevenueSummary(supabase, ctx.organization.id, branchId, tz)
      : Promise.resolve(EMPTY_REVENUE),
  ]);

  // Payment notifications carry the amount as their whole description, so an
  // unfiltered feed here is a running log of the gym's takings — which is
  // what P0.2's narrowing of `payments_select` exists to prevent. Migration
  // 0071 now enforces the same rule in `notifications_select`, so this is
  // defence in depth (and the only lock on a deployment where 0071 hasn't
  // been applied yet). See visibility.ts for the rule and why `plan_changed`
  // is deliberately not part of it.
  const visibleActivity = visibleNotifications(activity, { role: ctx.role, userId: ctx.userId });
  const unread = visibleActivity.filter((n) => !n.readAt);
  const branchSuffix = branchId ? `?branch=${branchId}` : "";
  const needsAttentionCount = expiring.length + (canSeePayments ? revenue.pendingCount : 0);

  const activityItems: NotificationItem[] = visibleActivity.map((n) => {
    const Icon = iconFor(n.type);
    const isUnread = !n.readAt;
    return {
      id: n.id,
      search: `${n.title} ${n.description ?? ""}`.toLowerCase(),
      dayKey: dayKeyInZone(n.created_at, tz),
      dayLabel: dayLabelInZone(n.created_at, tz),
      node: (
        <div
          className={`flex w-full items-center gap-3.5 border-b border-line px-4 py-3.5 text-left transition-colors last:border-b-0 md:px-5 ${
            isUnread ? "bg-hi/10" : ""
          }`}
        >
          <span
            className={`flex h-9 w-9 flex-shrink-0 items-center justify-center ${
              isUnread ? "bg-accent/10 text-accent" : "bg-sand text-mute"
            }`}
          >
            <Icon size={ICON_SIZE.nav} aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[13.5px] font-bold tracking-[-0.005em]">{n.title}</span>
            {n.description ? (
              <span className="truncate text-[11px] text-mute">{n.description}</span>
            ) : null}
          </span>
          <span className="flex flex-shrink-0 flex-col items-end gap-1">
            <span className="text-[10px] text-mute2">{timeAgo(n.created_at)}</span>
            {isUnread ? <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" aria-hidden /> : null}
          </span>
        </div>
      ),
    };
  });

  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8">
      {/* Refreshes the list itself while this page is open — the header
          badge already updates live via UnreadNotificationsProvider, this
          covers the actual feed content (new rows appearing, read state
          catching up if another tab marked one read). */}
      <RealtimeRefresher table="notifications" filter={`organization_id=eq.${ctx.organization.id}`} />
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-2xl tracking-[-0.025em]">Notifications</h1>
        {unread.length > 0 ? (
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
              <Link
                key={m.subscriptionId}
                href={`/dashboard/members/${m.memberId}${branchSuffix}`}
                className="flex w-full items-center gap-3.5 border-b border-line px-4 py-3.5 text-left transition-colors last:border-b-0 hover:bg-sand/50 md:px-5"
              >
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-accent/10 text-accent">
                  <WarningIcon size={ICON_SIZE.nav} aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13.5px] font-bold tracking-[-0.005em]">
                    {m.name} — membership expiring
                  </span>
                  <span className="truncate text-[11px] text-mute">
                    {m.plan} · ends {new Date(m.endsOn).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  </span>
                </span>
                <span className="flex flex-shrink-0 items-center gap-2.5">
                  <span className="whitespace-nowrap bg-accent/8 px-1.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] text-accent">
                    {m.daysLeft === 0 ? "today" : `${m.daysLeft}d`}
                  </span>
                  <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
                </span>
              </Link>
            ))}

            {canSeePayments &&
              pendingPayments.map((p) => (
                <Link
                  key={p.id}
                  href={`/dashboard/payments${branchSuffix}`}
                  className="flex w-full items-center gap-3.5 border-b border-line px-4 py-3.5 text-left transition-colors last:border-b-0 hover:bg-sand/50 md:px-5"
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
                  <span className="flex flex-shrink-0 items-center gap-2.5">
                    <span className="text-[13px] font-bold tabular-nums">
                      {formatMinor(p.amountMinor, p.currency)}
                    </span>
                    <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
                  </span>
                </Link>
              ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">Activity</span>
        {visibleActivity.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
            <span className="font-display text-base">Nothing yet</span>
            <p className="text-[12px] text-mute">Member, plan and payment activity will show up here.</p>
          </div>
        ) : (
          <NotificationsList items={activityItems} />
        )}
      </div>
    </div>
  );
}
