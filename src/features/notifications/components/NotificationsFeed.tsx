"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AsyncButton } from "@/components/AsyncButton";
import { SearchIcon, NotificationsIcon, AddMemberIcon, MembersIcon, PlansIcon, ReceiptIcon, RestoreIcon, BranchesIcon, ImportIcon, NextPageIcon, type IconType } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { NotificationType } from "@/features/notifications/create-notification";
import { NotificationFilterMenu } from "@/features/notifications/components/NotificationFilterMenu";
import type { ActivityFilter } from "@/features/notifications/categories";
import type { ActivityDisplayItem, ActivityPage } from "@/features/notifications/build-activity-page";
import type { NotificationCursor } from "@/features/notifications/queries";
import { markNotificationRead } from "@/features/notifications/actions";
import { loadMoreNotifications } from "@/app/dashboard/notifications/actions";

const NOTIFICATION_ICONS: Record<NotificationType, IconType> = {
  member_added: AddMemberIcon,
  member_transferred: MembersIcon,
  plan_changed: PlansIcon,
  payment_received: ReceiptIcon,
  payment_refunded: RestoreIcon,
  branch_added: BranchesIcon,
  csv_import_completed: ImportIcon,
};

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

function activityCountLabel(n: number): string {
  return `${n} ${n === 1 ? "activity" : "activities"}`;
}

/** A stable, cheap fingerprint of a fresh server render's first page — used
 * to notice when `initialItems`/`initialCursor` genuinely changed (a
 * realtime-triggered `router.refresh()`, or the page re-rendering after
 * "Mark all read" submits) versus just re-rendering with the same props.
 * Same "adjust state during render" idiom `UnreadNotificationsProvider`
 * already uses for its own initialCount resync. */
function fingerprint(items: ActivityDisplayItem[], cursor: NotificationCursor | null): string {
  return `${items.length}:${items[0]?.id ?? ""}:${items[0]?.unread ?? ""}:${cursor?.id ?? ""}`;
}

/**
 * The Notifications screen's activity feed — search, a compact category
 * filter, day-grouped cards that navigate to the record they're about, and
 * a "Load more" boundary instead of loading the whole history at once.
 *
 * Search and the category filter both run client-side over the pages
 * already loaded, same convention this app already uses for Transactions'
 * and Financial Reports' own tables (see ReportTable.tsx) — "Load more"
 * widens what search/filter can reach rather than a second server round
 * trip for every keystroke.
 */
export function NotificationsFeed({
  initialItems,
  initialCursor,
  branchId,
}: {
  initialItems: ActivityDisplayItem[];
  initialCursor: NotificationCursor | null;
  branchId: string | null;
}) {
  const [entries, setEntries] = useState(initialItems);
  const [cursor, setCursor] = useState(initialCursor);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [loadError, setLoadError] = useState<string | null>(null);
  // Ids marked read locally, ahead of the server round trip completing —
  // removes the unread dot the instant a card is opened rather than waiting
  // for a revalidated page. `entries[].unread` itself never mutates; this
  // is purely an override read at render time.
  const [locallyReadIds, setLocallyReadIds] = useState<ReadonlySet<string>>(new Set());

  const syncKey = fingerprint(initialItems, initialCursor);
  const [syncedKey, setSyncedKey] = useState(syncKey);
  if (syncKey !== syncedKey) {
    setSyncedKey(syncKey);
    setEntries(initialItems);
    setCursor(initialCursor);
    setLocallyReadIds(new Set());
  }

  function markReadLocally(ids: string[]) {
    const toSend = ids.filter((id) => !locallyReadIds.has(id));
    if (toSend.length === 0) return;
    setLocallyReadIds((prev) => {
      const next = new Set(prev);
      for (const id of toSend) next.add(id);
      return next;
    });
    // Fire-and-forget: the optimistic state above is the UI truth the
    // instant this runs. A failure here just means the badge/feed catch up
    // on the next real navigation instead of immediately — not worth a
    // toast for something the user didn't explicitly ask to do.
    for (const id of toSend) void markNotificationRead(id).catch(() => {});
  }

  const isUnread = (item: ActivityDisplayItem) =>
    item.unread && !item.ids.some((id) => locallyReadIds.has(id));

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return entries.filter((item) => {
      if (q && !item.searchText.includes(q)) return false;
      if (filter === "unread") {
        return item.unread && !item.ids.some((id) => locallyReadIds.has(id));
      }
      if (filter === "all") return true;
      return item.category === filter;
    });
  }, [entries, q, filter, locallyReadIds]);

  const groups = useMemo(() => {
    const byDay = new Map<string, { dayLabel: string; items: ActivityDisplayItem[] }>();
    for (const item of filtered) {
      const group = byDay.get(item.dayKey);
      if (group) group.items.push(item);
      else byDay.set(item.dayKey, { dayLabel: item.dayLabel, items: [item] });
    }
    return [...byDay.values()];
  }, [filtered]);

  async function handleLoadMore() {
    if (!cursor) return;
    const result: ActivityPage | { error: string } = await loadMoreNotifications(cursor, branchId);
    if ("error" in result) {
      setLoadError(result.error);
      return;
    }
    setLoadError(null);
    setEntries((prev) => [...prev, ...result.items]);
    setCursor(result.nextCursor);
  }

  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
        <span className="font-display text-base">You&apos;re all caught up</span>
        <p className="text-[12px] text-mute">No notifications yet.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="flex min-h-[42px] w-full flex-1 items-center gap-2.5 border-[1.5px] border-line bg-paper px-3.5">
          <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute2" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notifications"
            aria-label="Search notifications"
            className="w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute2"
          />
        </label>
        <NotificationFilterMenu value={filter} onChange={setFilter} />
      </div>

      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No matches</span>
          <p className="text-[12px] text-mute">
            {q
              ? "No notifications match your search."
              : "No notifications found for this filter."}
          </p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.dayLabel} className="flex flex-col">
            <div className="flex items-center gap-3.5 pb-2.5">
              <h2 className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">
                {group.dayLabel}
              </h2>
              <span className="h-px flex-1 bg-line" aria-hidden />
              <span className="whitespace-nowrap text-[11px] font-bold tabular-nums text-mute2">
                {activityCountLabel(group.items.length)}
              </span>
            </div>
            <div className="border-[1.5px] border-line bg-paper">
              {group.items.map((item) => (
                <ActivityRow
                  key={item.id}
                  item={item}
                  unread={isUnread(item)}
                  onOpen={() => markReadLocally(item.ids)}
                />
              ))}
            </div>
          </section>
        ))
      )}

      {loadError ? <p className="text-[11.5px] leading-relaxed text-accent">{loadError}</p> : null}

      {cursor !== null ? (
        <AsyncButton
          pendingLabel="Loading…"
          className="self-center border-[1.5px] border-ink px-4 py-2 text-[11px] font-bold uppercase tracking-[0.1em] transition hover:bg-ink hover:text-hi"
          onClick={handleLoadMore}
        >
          Load more
        </AsyncButton>
      ) : entries.length > 0 && !q && filter === "all" ? (
        <p className="text-center text-[11px] text-mute2">You&apos;re all caught up.</p>
      ) : null}
    </div>
  );
}

function ActivityRow({
  item,
  unread,
  onOpen,
}: {
  item: ActivityDisplayItem;
  unread: boolean;
  onOpen: () => void;
}) {
  const Icon = NOTIFICATION_ICONS[item.type as NotificationType] ?? NotificationsIcon;

  const content = (
    <>
      <span
        className={`flex h-9 w-9 flex-shrink-0 items-center justify-center ${
          unread ? "bg-accent/10 text-accent" : "bg-sand text-mute"
        }`}
      >
        <Icon size={ICON_SIZE.nav} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={`truncate text-[13.5px] tracking-[-0.005em] ${unread ? "font-bold" : "font-medium"}`}
        >
          {item.title}
        </span>
        {item.subtitle ? (
          <span className="truncate text-[11px] text-mute">{item.subtitle}</span>
        ) : null}
        {item.secondaryLabel ? (
          <span className="truncate text-[10px] text-mute2">+ {item.secondaryLabel}</span>
        ) : null}
      </span>
      <span className="flex flex-shrink-0 flex-col items-end gap-1">
        <span className="text-[10px] text-mute2">{timeAgo(item.createdAt)}</span>
        {unread ? <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" aria-hidden /> : null}
      </span>
      {item.href ? (
        <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
      ) : null}
    </>
  );

  const rowClassName = `flex w-full items-center gap-3.5 border-b border-line px-4 py-3.5 text-left transition-colors last:border-b-0 md:px-5 ${
    unread ? "bg-hi/10" : ""
  } ${item.href ? "hover:bg-sand/40" : ""}`;

  if (item.href) {
    return (
      <Link href={item.href} onClick={onOpen} className={rowClassName}>
        {content}
      </Link>
    );
  }

  // No known destination (a deleted/unresolvable record, or a type with no
  // natural target) — still a real row, just not a link. Clicking it still
  // marks it read, matching every other row's behavior.
  return (
    <button type="button" onClick={onOpen} className={rowClassName}>
      {content}
    </button>
  );
}
