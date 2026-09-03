"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { getUnreadNotificationCount } from "@/features/notifications/actions";

/**
 * Header bell — now a plain link to /dashboard/notifications instead of
 * opening a sheet (requirement #8), since notifications are a real page
 * now, not an ephemeral popover. Still a Client Component (fetches its own
 * unread count imperatively) for the same reason as before: it needs to
 * re-fetch on branch/navigation changes and layouts don't get
 * `searchParams` in this Next.js version — though the count itself is
 * org-scoped, not branch-scoped, so it's really just re-checking on every
 * navigation rather than reacting to `?branch=` specifically.
 */
export function NotificationsBell() {
  const searchParams = useSearchParams();
  const branchId = searchParams.get("branch");
  const [count, setCount] = useState(0);

  useEffect(() => {
    void getUnreadNotificationCount().then(setCount);
  }, [branchId]);

  const branchSuffix = branchId ? `?branch=${encodeURIComponent(branchId)}` : "";

  return (
    <Link
      href={`/dashboard/notifications${branchSuffix}`}
      aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
      className="press-scale relative flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center border-[1.5px] border-ink text-ink"
    >
      <BellIcon />
      {count > 0 ? (
        <span className="absolute -right-1.5 -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center bg-accent px-1 text-[9px] font-bold text-paper">
          {count > 9 ? "9+" : count}
        </span>
      ) : null}
    </Link>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}
