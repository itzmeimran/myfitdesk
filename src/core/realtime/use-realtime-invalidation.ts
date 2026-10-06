"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/core/db/browser-client";

export type RealtimeInvalidationSubscription = { table: string; filter: string };

/**
 * Subscribes to one or more tables' changes (RLS-scoped, via the browser
 * client — same access a user already has) and refreshes the current route
 * when something changes, so a payment/membership recorded from another tab
 * or device shows up without a manual reload. Coalesced so a burst
 * of changes (e.g. a CSV import, or two tables changing in the same
 * transaction) triggers one refresh, not several.
 *
 * All of a page's subscriptions are bound onto ONE channel rather than one
 * channel per table. Tested directly against the live project: several
 * separate channels created back-to-back (one per table, each with its own
 * `.subscribe()`) reliably reported "SUBSCRIBED" client-side but only the
 * first one or two actually registered a working postgres_changes listener
 * server-side — the rest joined the socket fine but silently never
 * delivered a single event, with no error surfaced anywhere. Reusing the
 * project's own layout-level notifications channel (already known to
 * deliver reliably) as a base and adding a second table's binding onto that
 * SAME channel object showed events immediately — a page's realtime needs
 * are cheap enough to combine into one channel with a small array of
 * `.on()` bindings, and doing that also means one join/one socket
 * round-trip per page instead of N.
 */
export function useRealtimeInvalidation(subscriptions: RealtimeInvalidationSubscription[]): void {
  const router = useRouter();
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Stabilizes the effect dependency against a fresh array literal on every
  // render (every call site builds `subscriptions` inline) without pulling
  // in a deep-compare helper — table/filter pairs are short and few.
  const key = subscriptions.map((s) => `${s.table}:${s.filter}`).join("|");

  useEffect(() => {
    if (subscriptions.length === 0) return;

    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let dirty = false;
    let nextRefreshAt = 0;
    const scheduleRefresh = () => {
      if (cancelled || !dirty || document.visibilityState !== "visible" || debounceRef.current) return;
      // An active campaign/import can emit hundreds of row changes. Keep the
      // page live at most once per 5s, with a quick first update. Hidden tabs
      // keep a dirty flag and refresh once when the user returns.
      debounceRef.current = setTimeout(() => {
        debounceRef.current = null;
        if (cancelled || document.visibilityState !== "visible") return;
        dirty = false;
        nextRefreshAt = Date.now() + 5_000;
        router.refresh();
      }, Math.max(400, nextRefreshAt - Date.now()));
    };
    const onVisible = () => scheduleRefresh();
    document.addEventListener("visibilitychange", onVisible);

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
      const topic = `rt:${key}`;
      let built = supabase.channel(topic);
      const onChange = () => {
        dirty = true;
        scheduleRefresh();
      };
      for (const { table, filter } of subscriptions) {
        built = built.on("postgres_changes", { event: "*", schema: "public", table, filter }, onChange);
      }
      channel = built.subscribe();
    });

    return () => {
      cancelled = true;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = null;
      document.removeEventListener("visibilitychange", onVisible);
      if (channel) void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands in for `subscriptions`
  }, [key, router]);
}
