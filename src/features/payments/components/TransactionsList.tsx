"use client";

import { useMemo, useState } from "react";
import { SearchIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { formatMinor } from "@/core/money/format";

export type TransactionItem = {
  id: string;
  /** Everything the search box matches on, already lowercased on the server
   * so the browser never re-derives it per keystroke. */
  search: string;
  /** Stable sort key for the day group, e.g. "2026-09-08". */
  dayKey: string;
  /** "MONDAY, 8 SEPTEMBER". */
  dayLabel: string;
  amountMinor: number;
  currency: string;
  /** The already-built row — a `ReceiptSheet` element created by the page, so
   * all 35 of its props stay wired exactly where they were before this
   * screen was restyled. */
  node: React.ReactNode;
};

/**
 * The Transactions screen's payment list: grouped by the day the money was
 * taken, each group headed by its own total.
 *
 * The search box filters **the payments on this page** — the method filter
 * and pagination are both resolved in the database (see
 * `listPaymentsForBranch`), but a name search would need a join this query
 * does not do, so it is a local narrowing of what is already on screen. The
 * placeholder says "on this page" rather than implying it reaches the whole
 * history.
 */
export function TransactionsList({
  items,
  filters,
}: {
  items: TransactionItem[];
  /** The method filter, rendered by the page (its links are server-side) but
   * laid out here so it shares one row with the search box, as the design has
   * it. */
  filters?: React.ReactNode;
}) {
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    const filtered = trimmed ? items.filter((i) => i.search.includes(trimmed)) : items;

    const byDay = new Map<string, { dayLabel: string; totalMinor: number; currency: string; items: TransactionItem[] }>();
    for (const item of filtered) {
      const group = byDay.get(item.dayKey);
      if (group) {
        group.totalMinor += item.amountMinor;
        group.items.push(item);
      } else {
        byDay.set(item.dayKey, {
          dayLabel: item.dayLabel,
          totalMinor: item.amountMinor,
          currency: item.currency,
          items: [item],
        });
      }
    }
    // The server already ordered payments newest-first, and a Map preserves
    // insertion order, so the groups come out in that same order.
    return [...byDay.values()];
  }, [items, query]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <label className="flex min-h-[42px] min-w-0 flex-1 items-center gap-2.5 border-[1.5px] border-line bg-paper px-3.5">
        <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute2" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by member or plan on this page"
          aria-label="Search payments on this page"
          className="w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute2"
        />
        </label>
        {filters}
      </div>

      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">No matches</span>
          <p className="text-[12px] text-mute">No payment on this page matches “{query.trim()}”.</p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.dayLabel} className="flex flex-col">
            <div className="flex items-center gap-3.5 pb-2.5">
              <h2 className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">
                {group.dayLabel}
              </h2>
              <span className="h-px flex-1 bg-line" aria-hidden />
              <span className="whitespace-nowrap text-[11.5px] font-bold tabular-nums">
                {formatMinor(group.totalMinor, group.currency)}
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
