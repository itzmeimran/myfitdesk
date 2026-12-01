"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { createClient } from "@/core/db/browser-client";
import { useToast } from "@/components/Toast";
import type { Role } from "@/core/auth/permissions";
import { canSeeNotification } from "@/features/notifications/visibility";

const UnreadNotificationsContext = createContext<number | null>(null);

/**
 * One realtime subscription for the whole dashboard shell, instead of one
 * per badge. `NotificationsBell`, `DashboardChrome` and `DashboardSidebar`
 * each render their own copy of the unread count (phone drawer, bottom
 * bar, tablet sidebar, header bell), and before this every one of them
 * would have needed its own channel to update live — three subscriptions
 * doing the same job. This wraps all three once in the layout and they
 * read from context instead.
 *
 * Local increment/decrement rather than a `router.refresh()` (the pattern
 * `RealtimeRefresher` uses elsewhere): a full route refresh to update one
 * number in a badge would re-fetch the entire current page's data too,
 * which is unnecessary work every time any org member gets a notification.
 * The two events this listens for are exactly the two operations that can
 * change the count, so the arithmetic can't drift:
 *   - a new `notifications` row is unread for everyone by construction (no
 *     read mark can exist yet), so it's always +1.
 *   - a new `notification_reads` row for *this* user means one row this
 *     user could still see as unread just got a read mark, so it's -1.
 *     Filtered to this user's own id — RLS already prevents seeing anyone
 *     else's read marks, but the filter also means another user's
 *     mark-all-read never touches this count. `markAllNotificationsRead`
 *     inserts several rows in one upsert; Postgres logical replication
 *     still emits one change event per row, so a batch decrements
 *     correctly one at a time rather than being collapsed into a single
 *     event that would only account for -1.
 * If the subscription itself drops and reconnects, a stale count is
 * corrected on the next full navigation (the layout re-runs
 * `countUnreadNotifications` on every request) — this is a live nice-to-
 * have on top of that, not the source of truth.
 */
export function UnreadNotificationsProvider({
  organizationId,
  userId,
  role,
  initialCount,
  children,
}: {
  organizationId: string;
  userId: string;
  /** Decides whether an incoming payment notification counts for this viewer
   * at all — see the visibility check in the INSERT handler below. */
  role: Role;
  initialCount: number;
  children: React.ReactNode;
}) {
  const [count, setCount] = useState(initialCount);
  const [syncedInitialCount, setSyncedInitialCount] = useState(initialCount);
  // Destructured rather than kept as the whole `toast` object: ToastProvider
  // hands out a new context value object on every render (e.g. whenever any
  // toast anywhere is shown or dismissed), but `success` itself is a stable
  // useCallback — depending on this instead of the object keeps the
  // subscription effect below from tearing down and reconnecting the
  // channel every time an unrelated toast fires.
  const { success: toastSuccess } = useToast();

  // The server-computed count is the source of truth for first paint and
  // every subsequent full navigation — resync to it rather than keep
  // accumulating client-side deltas across page loads. Adjusted during
  // render (the React-recommended alternative to an effect for "state
  // derived from a prop that also needs local edits" — same pattern as
  // MembersFilterBar's query/URL sync) rather than in a `useEffect`, which
  // would call `setState` synchronously inside the effect body and trigger
  // an extra render.
  if (initialCount !== syncedInitialCount) {
    setSyncedInitialCount(initialCount);
    setCount(initialCount);
  }

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    // `supabase.realtime`'s access token is fetched from the session
    // *lazily*, via a callback resolved on auth state changes — it isn't
    // available synchronously the instant a client is constructed. Calling
    // `.channel(...).subscribe()` immediately after `createClient()` races
    // that resolution: if the socket opens and joins the channel before
    // the token callback resolves, the join goes out unauthenticated, and
    // the server-side subscription is permanently pinned to the `anon`
    // role for its lifetime — RLS then silently drops every row (both
    // `notifications` and `notification_reads` require `auth.uid()`), so
    // the badge just never updates, with no error anywhere. Confirmed
    // directly against the live project: querying `realtime.subscription`
    // showed `claims.role: "anon"` with no `sub` for this channel, while a
    // channel that happened to win the race showed the real user's claims.
    // Awaiting `setAuth()` (no-arg — it re-runs that same callback and
    // applies the result) before creating the channel forces the token to
    // be in place first, removing the race rather than hoping to win it.
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase
        .channel(`rt:unread:${organizationId}:${userId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "notifications", filter: `organization_id=eq.${organizationId}` },
          (payload) => {
            // `new` is typed `unknown` by the client — read defensively
            // rather than assert.
            const row = payload.new as {
              title?: unknown;
              description?: unknown;
              type?: unknown;
              created_by?: unknown;
            };

            // A payment notification's description IS the amount, so this
            // toast was the one surface that leaked the gym's takings to a
            // trainer without them navigating anywhere — no page filter could
            // have caught it. Migration 0071 withholds those rows in
            // `notifications_select`, and Realtime evaluates RLS per
            // subscriber, so the event no longer arrives at all; this check
            // covers a deployment where 0071 isn't applied yet and keeps the
            // badge from counting a row the list won't show. An unreadable
            // payload falls through as visible, which is right: post-0071,
            // a row that was delivered is a row this viewer may see.
            const visible = canSeeNotification(
              {
                type: typeof row.type === "string" ? row.type : "",
                created_by: typeof row.created_by === "string" ? row.created_by : null,
              },
              { role, userId },
            );
            if (!visible) return;

            setCount((c) => c + 1);
            // Centralized surface (requirement #7): every notification this
            // provider already tracks for the badge also gets a toast, so a
            // colleague doesn't have to be staring at the bell to notice a
            // payment or membership event as it happens.
            if (typeof row.title === "string" && !(row.type === "k90_network_confirmed" && row.created_by === userId)) {
              toastSuccess(
                typeof row.description === "string" && row.description
                  ? `${row.title} — ${row.description}`
                  : row.title,
              );
            }
          },
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "notification_reads", filter: `user_id=eq.${userId}` },
          () => setCount((c) => Math.max(0, c - 1)),
        )
        .subscribe();
    });

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [organizationId, userId, role, toastSuccess]);

  return (
    <UnreadNotificationsContext.Provider value={count}>{children}</UnreadNotificationsContext.Provider>
  );
}

/** Reads the live count; `fallback` covers a badge rendered outside the
 * provider (there shouldn't be one in the dashboard shell, but a prop
 * default is cheaper than a required provider everywhere). */
export function useUnreadNotifications(fallback: number): number {
  const value = useContext(UnreadNotificationsContext);
  return value ?? fallback;
}
