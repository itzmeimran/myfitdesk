"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getExpiringSoon, getOverviewStats, getRevenueSummary, EMPTY_REVENUE, type ExpiringSoonItem } from "@/features/dashboard/queries";
import { listPendingConfirmationPayments, type PendingConfirmationPayment } from "@/features/payments/queries";
import { countUnreadNotifications } from "@/features/notifications/queries";
import { isMissingTableError } from "@/core/db/missing-table";
import { canHandlePayments } from "@/core/auth/permissions";

export type NotificationsSummary = {
  branchName: string | null;
  expiring: ExpiringSoonItem[];
  expiringTotal: number;
  pendingPayments: PendingConfirmationPayment[];
  pendingTotal: number;
};

const EMPTY: NotificationsSummary = {
  branchName: null,
  expiring: [],
  expiringTotal: 0,
  pendingPayments: [],
  pendingTotal: 0,
};

/**
 * Backs the header notifications bell. A Server Action rather than a prop
 * from `dashboard/layout.tsx` because the bell needs to follow the active
 * `?branch=` scope, and layouts don't get `searchParams` in this Next.js
 * version (same reason BranchSwitchSheet and DashboardChrome are Client
 * Components) — the bell reads its own branch id client-side and calls this
 * directly, the same imperative-server-action pattern AddMemberForm uses.
 */
export async function getNotificationsSummary(branchId?: string | null): Promise<NotificationsSummary> {
  const ctx = await getSessionContext(branchId ?? undefined);
  if (!ctx.currentBranch) return EMPTY;

  // Trainers have no payment access at all (payments_select RLS excludes
  // them) — skip those two queries rather than let them fail under RLS.
  // A user can additionally turn either section off for themselves
  // (user_preferences.bell_show_*, Settings' "Personal preferences" card) —
  // that's a personal display choice, independent of what RLS would allow
  // them to see.
  const canSeePayments = canHandlePayments(ctx.role) && ctx.preferences.bellShowPendingPayments;
  const showExpiring = ctx.preferences.bellShowExpiring;

  const supabase = await createClient();
  const tz = ctx.currentBranch.timezone;
  const [expiring, stats, pendingPayments, revenue] = await Promise.all([
    showExpiring
      ? getExpiringSoon(supabase, ctx.organization.id, ctx.currentBranch.id, tz)
      : Promise.resolve([]),
    showExpiring
      ? getOverviewStats(supabase, ctx.organization.id, ctx.currentBranch.id, tz)
      : Promise.resolve(null),
    canSeePayments
      ? listPendingConfirmationPayments(supabase, ctx.organization.id, ctx.currentBranch.id)
      : Promise.resolve([]),
    canSeePayments
      ? getRevenueSummary(supabase, ctx.organization.id, ctx.currentBranch.id, tz)
      : Promise.resolve(EMPTY_REVENUE),
  ]);

  return {
    branchName: ctx.currentBranch.name,
    expiring,
    expiringTotal: stats?.expiringIn7Days ?? 0,
    pendingPayments,
    pendingTotal: canSeePayments ? revenue.pendingCount : 0,
  };
}

/** Backs the header bell's badge count — this user's own unread total,
 * org-scoped (not branch-scoped) so it works from a place layouts don't get
 * `?branch=` (see getNotificationsSummary's own comment for why). */
export async function getUnreadNotificationCount(): Promise<number> {
  const ctx = await getSessionContext();
  const supabase = await createClient();
  return countUnreadNotifications(supabase, ctx.organization.id);
}

/**
 * Marks every notification this user hasn't read as read — *for them only*.
 *
 * Read state is per (notification, user) since migration 0024, so this
 * writes one read mark per unread row for the calling user and leaves
 * every other user's badge exactly where it was. `upsert` with
 * ignoreDuplicates keeps it idempotent against a double-click or a race
 * with the realtime refresh.
 */
export async function markAllNotificationsRead(): Promise<void> {
  const ctx = await getSessionContext();
  const supabase = await createClient();

  const { data: unread, error: readError } = await supabase
    .from("notifications")
    .select("id, notification_reads!left(user_id)")
    .eq("organization_id", ctx.organization.id)
    .eq("notification_reads.user_id", ctx.userId)
    .limit(500);

  if (readError) {
    if (isMissingTableError(readError)) return;
    throw new Error(`Couldn't mark notifications read: ${readError.message}`);
  }

  const ids = (unread ?? [])
    .filter((n) => {
      const reads = (n as { notification_reads?: { user_id: string }[] | null }).notification_reads;
      return !reads || reads.length === 0;
    })
    .map((n) => n.id);

  if (ids.length === 0) {
    revalidatePath("/dashboard/notifications");
    return;
  }

  const { error } = await supabase
    .from("notification_reads")
    .upsert(
      ids.map((id) => ({ notification_id: id, user_id: ctx.userId })),
      { onConflict: "notification_id,user_id", ignoreDuplicates: true },
    );

  if (error && !isMissingTableError(error)) {
    throw new Error(`Couldn't mark notifications read: ${error.message}`);
  }

  revalidatePath("/dashboard/notifications");
  revalidatePath("/dashboard");
}

/**
 * Marks several notifications read for the calling user in ONE round trip,
 * for the web feed and Overview's Recent activity (opening a grouped card
 * marks every notification in the group).
 *
 * Deliberately no `revalidatePath`: a Server Function that revalidates
 * re-renders the page it was called from AND drops the client Router Cache
 * for every visited page (Next 16 revalidatePath docs). Both callers already
 * clear the unread dot optimistically, and the header badge drops live via
 * UnreadNotificationsProvider's `notification_reads` subscription, so a
 * re-render would only repeat what is already on screen. Calling the
 * per-id action once per grouped notification used to cost one full page
 * render each, which was the bulk of /dashboard/notifications' invocations.
 */
export async function markNotificationsRead(notificationIds: string[]): Promise<void> {
  const ids = [...new Set(notificationIds)].filter((id) => typeof id === "string" && id.length > 0).slice(0, 200);
  if (ids.length === 0) return;
  const ctx = await getSessionContext();
  const supabase = await createClient();

  const { error } = await supabase
    .from("notification_reads")
    .upsert(
      ids.map((id) => ({ notification_id: id, user_id: ctx.userId })),
      { onConflict: "notification_id,user_id", ignoreDuplicates: true },
    );

  if (error && !isMissingTableError(error)) {
    throw new Error(`Couldn't mark notifications read: ${error.message}`);
  }
}

/** Marks one notification read for the calling user only. Kept for the
 * Android app (`notifications.markRead`); the web uses markNotificationsRead. */
export async function markNotificationRead(notificationId: string): Promise<void> {
  const ctx = await getSessionContext();
  const supabase = await createClient();

  const { error } = await supabase
    .from("notification_reads")
    .upsert(
      { notification_id: notificationId, user_id: ctx.userId },
      { onConflict: "notification_id,user_id", ignoreDuplicates: true },
    );

  if (error && !isMissingTableError(error)) {
    throw new Error(`Couldn't mark this notification read: ${error.message}`);
  }

  revalidatePath("/dashboard/notifications");
  revalidatePath("/dashboard");
}
