"use client";

import { useMemo, useState } from "react";
import { SearchIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export type NotificationItem = {
  id: string;
  /** Everything the search box matches on, already lowercased on the server —
   * same convention as `TransactionsList`'s own `search` field. */
  search: string;
  /** Stable sort key for the day group, e.g. "2026-09-08". */
  dayKey: string;
  /** "THURSDAY, 17 SEPTEMBER". */
  dayLabel: string;
  /** The already-built row. */
  node: React.ReactNode;
};

/**
 * The Notifications screen's activity list — restyled to match the
 * Transactions screen's own shape (see `TransactionsList.tsx`): a search box
 * above, then rows grouped under a day heading inside one bordered box per
 * day, rather than a flat unbordered list. Kept as its own component instead
 * of reusing `TransactionsList` directly because a notification has no
 * amount to total per day — the day header shows a plain count instead.
 */
export function NotificationsList({ items }: { items: NotificationItem[] }) {
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    const filtered = trimmed ? items.filter((i) => i.search.includes(trimmed)) : items;

    const byDay = new Map<string, { dayLabel: string; items: NotificationItem[] }>();
    for (const item of filtered) {
      const group = byDay.get(item.dayKey);
      if (group) {
        group.items.push(item);
      } else {
        byDay.set(item.dayKey, { dayLabel: item.dayLabel, items: [item] });
      }
    }
    // The server already orders activity newest-first, and a Map preserves
    // insertion order, so the groups come out in that same order.
    return [...byDay.values()];
  }, [items, query]);

  return (
    <div className="flex flex-col gap-6">
      <label className="flex min-h-[42px] w-full items-center gap-2.5 border-[1.5px] border-line bg-paper px-3.5">
        <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute2" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search activity"
          aria-label="Search activity"
          className="w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute2"
        />
      </label>

      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No matches</span>
          <p className="text-[12px] text-mute">No activity matches “{query.trim()}”.</p>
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
                {group.items.length}
              </span>
            </div>
            <div className="border-[1.5px] border-line bg-paper">
              {group.items.map((item) => (
                <div key={item.id}>{item.node}</div>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
