"use client";

/**
 * Catches anything thrown while rendering a dashboard route, or by a void
 * server action bound straight to a `<form action>` (Plans' Archive, Roles'
 * Revoke, Payments' Confirm/Reject, freeze/unfreeze, restore, sign out —
 * all of which throw for ordinary permission and validation outcomes).
 *
 * It sits *inside* `dashboard/layout.tsx`, so the header, the nav rail and
 * the bottom tabs all survive: the user keeps a working app around the
 * failure instead of being dropped onto a blank page. That is the whole
 * point of putting it here rather than only at the root.
 *
 * Auto-retries a bounded few times behind a skeleton before falling back to
 * the "Try again" card. This exists because of a real, measured pattern:
 * Supabase's gateway occasionally 504s a read for ~5s with no query-level
 * cause (confirmed against its own logs — Postgres never restarted, no
 * locks, no slow query; the *next* request typically succeeds within
 * milliseconds). Every one of the "Failed to load X: Gateway Timeout"
 * runtime errors this app has produced is that shape.
 *
 * Deliberately NOT retried synchronously inside the failing request itself
 * (unlike `core/db/retryable-error.ts`'s clock-skew/cold-start retry, which
 * uses short ~150-450ms delays because *those* failures reject fast). A
 * Gateway Timeout takes ~5s to even fail, and dashboard routes have no
 * `maxDuration` override — stacking a second 5s attempt inside the same
 * request risks the platform killing the function outright, which is worse
 * than the error screen this is trying to avoid. Each retry here is instead
 * a fresh `reset()` — a new request with its own time budget — so retries
 * can never compound into one over-long invocation.
 *
 * Can't classify the error by message here to skip retrying a real bug:
 * Next redacts a Server Component error's message to a generic string in
 * production (see `error.md`'s own "prevent leaking sensitive details"),
 * so every error looks the same to this boundary. Retrying blind costs a
 * genuine bug a few extra seconds of skeleton before the same "Try again"
 * card appears — an acceptable trade for making the transient case (100% of
 * what's shown up in production so far) self-heal invisibly instead.
 *
 * The attempt counter deliberately lives in module scope, not component
 * state. Verified against a real signed-in browser (a throwaway page that
 * always throws, driven over CDP — see [[verify-in-a-real-browser]]) that
 * Next mounts a genuinely *new* instance of this component every time
 * `reset()` fails again — a `useRef`/`useState` counter measurably reset to
 * its initial value on every attempt (logged a fresh random instance id each
 * time), which made a naive per-instance counter retry forever instead of
 * ever reaching the fallback. `RETRY_ATTEMPTS`, keyed by pathname, survives
 * that remount because the module itself isn't re-evaluated, only the
 * component function is re-invoked. A window is used instead of a bare
 * lifetime count so one route's exhausted retries from an earlier, unrelated
 * incident don't suppress retrying a genuinely new failure on that same
 * route minutes later.
 */

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ErrorState } from "@/components/ErrorState";
import { SkelBlock, SkelTileGrid, SkelRows } from "@/features/dashboard/components/Skeleton";

/** Delays before each auto-retry. Short on purpose — the logs show the very
 * next request after a 504 typically succeeds within milliseconds, so this
 * isn't backing off from an overloaded server, just giving a millisecond-
 * scale blip room to pass. Two attempts: the first clears the common case,
 * the second covers a slightly longer stall. */
const AUTO_RETRY_DELAYS_MS = [900, 2200] as const;

/** How long a burst of failures on the same route counts as "the same
 * incident" for attempt-counting purposes. Comfortably longer than the two
 * retry delays above combined, so a real retry sequence is never split
 * across two windows and treated as two fresh incidents. */
const RETRY_WINDOW_MS = 20_000;

const RETRY_ATTEMPTS = new Map<string, { count: number; windowStartedAt: number }>();

/** Records one more failure for `key` and returns this attempt's 1-based
 * index within its incident window, starting a fresh window (and fresh
 * count) if the last failure on this key was too long ago to be the same
 * incident. */
function recordAttempt(key: string): number {
  const now = Date.now();
  const existing = RETRY_ATTEMPTS.get(key);
  if (existing && now - existing.windowStartedAt < RETRY_WINDOW_MS) {
    existing.count += 1;
    return existing.count;
  }
  RETRY_ATTEMPTS.set(key, { count: 1, windowStartedAt: now });
  return 1;
}

function ReconnectingSkeleton() {
  return (
    <div className="flex flex-col gap-6 px-4 py-5 md:px-8 md:py-8" aria-busy="true" aria-live="polite">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-mute3">Reconnecting…</p>
      <div className="flex flex-col gap-2">
        <SkelBlock className="h-6 w-3/5" />
        <SkelBlock className="h-2.5 w-2/5" />
      </div>
      <SkelTileGrid />
      <SkelRows count={3} />
    </div>
  );
}

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const pathname = usePathname();
  // A lazy initializer runs exactly once per component instance — and since
  // this component gets a genuinely fresh instance on every failed retry
  // (see the module doc comment above), that's exactly "once per attempt".
  // Deriving the fallback decision straight from it means no setState is
  // needed just to react to an effect's own timing.
  const [attempt] = useState(() => recordAttempt(pathname));
  const delayIndex = attempt - 1;
  const showFallback = delayIndex >= AUTO_RETRY_DELAYS_MS.length;

  useEffect(() => {
    // Vercel's runtime error groups are the only place these are aggregated
    // (Hobby-plan runtime logs are kept for an hour; the error groups go back
    // days), so make sure a client-side throw reaches them too.
    console.error("Dashboard route error", error);
  }, [error]);

  useEffect(() => {
    if (showFallback) return;
    const timer = setTimeout(reset, AUTO_RETRY_DELAYS_MS[delayIndex]);
    return () => clearTimeout(timer);
  }, [showFallback, delayIndex, reset]);

  if (!showFallback) {
    return <ReconnectingSkeleton />;
  }

  return (
    <ErrorState
      title="Something went wrong here"
      description="This screen couldn't load. Your gym's data is safe — nothing was changed. Try again, and if it keeps happening, note the reference below."
      digest={error.digest}
      onRetry={() => {
        // Clears this route's window so the manual click gets its own fresh
        // auto-retry budget rather than being treated as a continuation of
        // the incident that just exhausted its automatic attempts.
        RETRY_ATTEMPTS.delete(pathname);
        reset();
      }}
    />
  );
}
