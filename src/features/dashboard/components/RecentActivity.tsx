import Link from "next/link";
import type { NotificationRow } from "@/features/notifications/queries";
import { NextIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/** Same relative formatting the Notifications page uses, so a row reads
 * identically in both places. */
function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/**
 * The last few things that happened in this gym, on Overview.
 *
 * The `notifications` table (migration 0016, per-user read state in 0024)
 * has been fully built and live-refreshed since the P2 realtime pass, and
 * the only way into it was the header bell — so a member added or a payment
 * recorded by a colleague at the other end of the gym was invisible on the
 * screen everyone actually sits on.
 *
 * Read state is shown but nothing is marked read here: opening Overview is
 * not the same as having read an item, and clearing a colleague-facing
 * badge as a side effect of landing on the home screen is precisely the bug
 * migration 0024 was written to fix. Marking read stays on
 * /dashboard/notifications, where it is a deliberate action.
 *
 * No empty state — an account with no activity yet is already looking at
 * Overview's own "No members yet" prompt, and a second "nothing here" box
 * under it would just be noise.
 */
export function RecentActivity({ items, href }: { items: NotificationRow[]; href: string }) {
  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2.5">
        <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Recent activity</h2>
        {/* Deliberately not "N unread": the header bell already owns that
            number, and a second copy computed from a five-row slice would
            either disagree with it or cost another round trip to agree. */}
        <Link href={href} className="flex items-center gap-1.5 text-[11px] font-bold text-accent">
          View all
          <NextIcon size={ICON_SIZE.button} aria-hidden />
        </Link>
      </div>
      <div className="flex flex-col border-[1.5px] border-line">
        {items.map((n) => (
          <div
            key={n.id}
            className="flex items-start gap-2.5 border-b border-line px-3 py-2.5 last:border-b-0"
          >
            <span
              aria-hidden
              className={`mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full ${
                n.readAt ? "bg-line" : "bg-accent"
              }`}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[12.5px] font-bold">{n.title}</span>
              {n.description ? (
                <span className="truncate text-[10.5px] text-mute">{n.description}</span>
              ) : null}
            </span>
            <span className="flex-shrink-0 pt-0.5 text-[10px] text-mute">
              {timeAgo(n.created_at)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
