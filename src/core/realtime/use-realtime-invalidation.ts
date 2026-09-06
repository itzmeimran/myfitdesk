"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/core/db/browser-client";

/**
 * Subscribes to one table's changes (RLS-scoped, via the browser client —
 * same access a user already has) and refreshes the current route when
 * something changes, so a payment/membership recorded from another tab or
 * device shows up without a manual reload. Deliberately targeted — one
 * table + one filter per call site (Payments/Members/Overview/member
 * detail/notifications), not a blanket subscribe-to-everything (see
 * CLAUDE.md's realtime scoping note). Debounced slightly so a burst of
 * changes (e.g. a CSV import) triggers one refresh, not dozens.
 *
 * `filter` is a PostgREST-style single-column filter (e.g.
 * `branch_id=eq.<uuid>`), or `null` to skip subscribing (e.g. no current
 * branch resolved yet).
 */
export function useRealtimeInvalidation(table: string, filter: string | null): void {
  const router = useRouter();
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!filter) return;

    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    // The realtime socket's auth token is resolved from the session via an
    // async callback, not available the instant the client is constructed.
    // Subscribing immediately races that resolution: if the channel joins
    // before the token is applied, the join is pinned to the `anon` role
    // for the subscription's whole lifetime, and every one of these tables
    // has an RLS policy keyed on `auth.uid()` — so `anon` silently receives
    // nothing, with no error anywhere to explain why refreshes stopped
    // arriving. Confirmed directly against the live project (querying
    // `realtime.subscription` showed `claims.role: "anon"`, no `sub`, for a
    // channel that lost this race). Awaiting `setAuth()` (no-arg — re-runs
    // the token callback and applies the result) before creating the
    // channel closes the race instead of leaving it to timing luck.
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase
        .channel(`rt:${table}:${filter}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table, filter },
          () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
            debounceRef.current = setTimeout(() => router.refresh(), 400);
          },
        )
        .subscribe();
    });

    return () => {
      cancelled = true;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [table, filter, router]);
}
