import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { listNotifications } from "@/features/notifications/queries";
import { visibleNotifications } from "@/features/notifications/visibility";
import { getExpiringSoon, getRevenueSummary, EMPTY_REVENUE } from "@/features/dashboard/queries";
import { canHandlePayments } from "@/core/auth/permissions";
import { listPendingConfirmationPayments } from "@/features/payments/queries";
import { markAllNotificationsRead } from "@/features/notifications/actions";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { formatMinor } from "@/core/money/format";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmIcon } from "@/core/ui/icons";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";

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

          {expiring.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {expiring.map((m) => (
                <Link
                  key={m.subscriptionId}
                  href={`/dashboard/members/${m.memberId}${branchSuffix}`}
                  className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 hover:border-ink"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-bold">{m.name} — membership expiring</span>
                    <span className="text-[10.5px] text-mute">
                      {m.plan} · ends {new Date(m.endsOn).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                    </span>
                  </span>
                  <span className="flex-shrink-0 bg-accent/8 px-1.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] text-accent">
                    {m.daysLeft === 0 ? "today" : `${m.daysLeft}d`}
                  </span>
                </Link>
              ))}
            </div>
          ) : null}

          {canSeePayments && pendingPayments.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {pendingPayments.map((p) => (
                <Link
                  key={p.id}
                  href={`/dashboard/payments${branchSuffix}`}
                  className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 hover:border-ink"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-bold">{p.memberName} — payment due confirmation</span>
                    <span className="text-[10.5px] text-mute">{p.method.replace("_", " ")}</span>
                  </span>
                  <span className="flex-shrink-0 text-[13px] font-bold">{formatMinor(p.amountMinor, p.currency)}</span>
                </Link>
              ))}
            </div>
          ) : null}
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
          <div className="flex flex-col">
            {visibleActivity.map((n) => (
              <div
                key={n.id}
                className={`flex items-start gap-3 border-b border-line py-3 last:border-b-0 ${
                  n.readAt ? "" : "bg-hi/10"
                }`}
              >
                <span className={`mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full ${n.readAt ? "bg-line" : "bg-accent"}`} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[13px] font-bold">{n.title}</span>
                  {n.description ? <span className="text-[11.5px] text-mute">{n.description}</span> : null}
                </div>
                <span className="flex-shrink-0 text-[10px] text-mute">{timeAgo(n.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
