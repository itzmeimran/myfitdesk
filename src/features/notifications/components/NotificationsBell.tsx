"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { NotificationsIcon } from "@/core/ui/icons";
import { useUnreadNotifications } from "@/features/notifications/components/UnreadNotificationsProvider";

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
export function NotificationsBell({ initialCount }: { initialCount: number }) {
  const searchParams = useSearchParams();
  const branchId = searchParams.get("branch");
  // Seeded from the layout for first paint; after that, live via the
  // shared realtime subscription in UnreadNotificationsProvider rather
  // than a poll or a re-fetch on every navigation.
  const count = useUnreadNotifications(initialCount);

  const branchSuffix = branchId ? `?branch=${encodeURIComponent(branchId)}` : "";

  return (
    <Link
      href={`/dashboard/notifications${branchSuffix}`}
      prefetch={false}
      aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
      className="press-scale relative flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center border-[1.5px] border-ink text-ink"
    >
      <NotificationsIcon size={16} aria-hidden />
      {count > 0 ? (
        // Smaller and slightly less saturated than a full accent block — it
        // needs to read as "something's here", not compete with the KPI
        // tiles and money figures on the page underneath it.
        <span className="absolute -right-1 -top-1 flex h-[15px] min-w-[15px] items-center justify-center bg-accent/85 px-1 text-[8.5px] font-bold text-paper">
          {count > 9 ? "9+" : count}
        </span>
      ) : null}
    </Link>
  );
}

