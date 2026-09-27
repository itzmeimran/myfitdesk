"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { touchOwnerActivity } from "../actions";

const CLIENT_TOUCH_INTERVAL_MS = 15 * 60 * 1000;

/** Foreground navigation or direct interaction, never a token refresh or
 * background auth task. The database independently throttles this too. */
export function OwnerActivityTracker({ organizationId }: { organizationId: string }) {
  const pathname = usePathname();
  const lastTouchAt = useRef(0);

  useEffect(() => {
    const touch = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastTouchAt.current < CLIENT_TOUCH_INTERVAL_MS) return;
      lastTouchAt.current = now;
      void touchOwnerActivity(organizationId);
    };

    touch();
    window.addEventListener("pointerdown", touch, { passive: true });
    window.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", touch);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", touch);
    };
  }, [organizationId, pathname]);
  return null;
}
