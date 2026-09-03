"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/core/db/browser-client";

/**
 * Subscribes to one table's changes (RLS-scoped, via the browser client —
 * same access a user already has) and refreshes the current route when
 * something changes, so a payment/membership recorded from another tab or
 * device shows up without a manual reload. Deliberately targeted — one
 * table + one filter per call site (Payments/Members/Overview/notifications
 * badge), not a blanket subscribe-to-everything (see CLAUDE.md's realtime
 * scoping note). Debounced slightly so a burst of changes (e.g. a CSV
 * import) triggers one refresh, not dozens.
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
    const channel = supabase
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

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      supabase.removeChannel(channel);
    };
  }, [table, filter, router]);
}
