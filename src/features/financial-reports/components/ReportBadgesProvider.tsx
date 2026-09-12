"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { createClient } from "@/core/db/browser-client";
import { ZERO_REPORT_BADGES, type ReportCategoryBadgeMap } from "@/features/financial-reports/badge-types";
import type { ReportCategoryId } from "@/features/financial-reports/catalog";

const ReportBadgesContext = createContext<ReportCategoryBadgeMap | null>(null);

/**
 * Live "unseen activity" counts for the Financial Reports sidebar group —
 * see migration `0061`'s own comment for what each category actually
 * counts. Mirrors `UnreadNotificationsProvider`'s shape closely: one
 * subscription for the whole dashboard shell (mounted once in the layout,
 * every badge reads from context instead of opening its own channel),
 * local increment/decrement instead of a full `router.refresh()`, and
 * resynced from the server-computed value on every full navigation.
 *
 * Per-owner, not per-organization: an org can have more than one owner
 * account, and one owner opening a category must never clear a co-owner's
 * own badge. `report_category_views`' RLS restricts every row to its own
 * `user_id`, and the subscription below filters the same way, so a
 * co-owner's "viewed" write never reaches this client at all.
 */
export function ReportBadgesProvider({
  organizationId,
  userId,
  initialBadges,
  children,
}: {
  organizationId: string;
  userId: string;
  initialBadges: ReportCategoryBadgeMap;
  children: React.ReactNode;
}) {
  const [badges, setBadges] = useState(initialBadges);
  // Adjust-during-render, same pattern UnreadNotificationsProvider and
  // PeriodSelector already use: the server-computed value is the source of
  // truth for first paint and every subsequent full navigation, rather than
  // accumulating client-side deltas across page loads forever.
  const [synced, setSynced] = useState(initialBadges);
  if (initialBadges !== synced) {
    setSynced(initialBadges);
    setBadges(initialBadges);
  }

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    const bump = (categories: ReportCategoryId[]) => {
      setBadges((b) => {
        const next = { ...b };
        for (const c of categories) next[c] = (next[c] ?? 0) + 1;
        return next;
      });
    };

    // Same race this app has already hit once (see
    // UnreadNotificationsProvider/use-realtime-invalidation.ts): the
    // realtime socket's auth token resolves lazily, and a channel that
    // joins before it resolves is permanently pinned to the `anon` role,
    // so RLS silently drops every event with no error anywhere. Awaiting
    // `setAuth()` first removes the race instead of hoping to win it.
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase
        .channel(`rt:report-badges:${organizationId}:${userId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "payments", filter: `organization_id=eq.${organizationId}` },
          () => bump(["revenue", "accounts"]),
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "member_subscriptions",
            filter: `organization_id=eq.${organizationId}`,
          },
          () => bump(["memberships"]),
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "inventory_sales",
            filter: `organization_id=eq.${organizationId}`,
          },
          () => bump(["sales"]),
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "expenses", filter: `organization_id=eq.${organizationId}` },
          () => bump(["expenses", "accounts"]),
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "report_category_views",
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            const row = payload.new as { category?: unknown; organization_id?: unknown };
            if (row.organization_id !== organizationId || typeof row.category !== "string") return;
            const category = row.category as ReportCategoryId;
            setBadges((b) => (category in b ? { ...b, [category]: 0 } : b));
          },
        )
        .subscribe();
    });

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [organizationId, userId]);

  return <ReportBadgesContext.Provider value={badges}>{children}</ReportBadgesContext.Provider>;
}

/** Reads the live per-category badge map; falls back to all-zero for a
 * badge rendered outside the provider (staff/trainer never mount it — they
 * never see the Financial Reports nav group this feeds). */
export function useReportCategoryBadges(): ReportCategoryBadgeMap {
  return useContext(ReportBadgesContext) ?? ZERO_REPORT_BADGES;
}
