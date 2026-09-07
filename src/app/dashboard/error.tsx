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
 */

import { useEffect } from "react";
import { ErrorState } from "@/components/ErrorState";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Vercel's runtime error groups are the only place these are aggregated
    // (Hobby-plan runtime logs are kept for an hour; the error groups go back
    // days), so make sure a client-side throw reaches them too.
    console.error("Dashboard route error", error);
  }, [error]);

  return (
    <ErrorState
      title="Something went wrong here"
      description="This screen couldn't load. Your gym's data is safe — nothing was changed. Try again, and if it keeps happening, note the reference below."
      digest={error.digest}
      onRetry={reset}
    />
  );
}
