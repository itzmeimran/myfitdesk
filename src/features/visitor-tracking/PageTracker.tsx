"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { isTrackedPublicPath } from "./constants";
import { sendPageview } from "./send-pageview";

/**
 * Counts one page view per navigation on public pages. Render once, in the
 * root layout: that is the only layout shared by the public pages, so the
 * component itself skips anything that isn't a tracked public path (the
 * proxy only issues the visitor cookie on those same paths).
 */
export function PageTracker({ gymId }: { gymId: string }) {
  const pathname = usePathname();
  // React StrictMode runs effects twice in development; the ref survives
  // that, so the second run sees the path was already sent.
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || !isTrackedPublicPath(pathname)) return;
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    void sendPageview({ eventId: crypto.randomUUID(), gymId, path: pathname });
  }, [pathname, gymId]);

  return null;
}
