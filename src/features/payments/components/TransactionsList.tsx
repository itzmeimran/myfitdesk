"use client";

import { useMemo, useState } from "react";
import { SearchIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EmptyState } from "@/components/EmptyState";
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

/** A member who still owes money on a membership. Not a payment, so it has no
 * day to group under — it is listed in its own pinned section instead. */
export type DueItem = {
  id: string;
  search: string;
  dueMinor: number;
  currency: string;
  node: React.ReactNode;
};

/**
 * The Transactions screen's payment list: grouped by the day the money was
 * taken, each group headed by its own total, with outstanding membership dues
 * pinned above in a tinted section so they can't be mistaken for (or lost
 * among) completed payments.
 *
 * The search box filters **the rows on this page** — the method filter, date
 * range and pagination are all resolved in the database (see
 * `listPaymentsForBranch`), but a name search would need a join this query
 * does not do, so it is a local narrowing of what is already on screen. The
 * placeholder says "on this page" rather than implying it reaches the whole
 * history.
 */
export function TransactionsList({
  items,
  dueItems = [],
  filters,
  emptyState,
}: {
  items: TransactionItem[];
  dueItems?: DueItem[];
  /** The select / date-range controls, rendered by the page (they navigate via
   * the URL) but laid out here so they share one row with the search box. */
  filters?: React.ReactNode;
  /** Shown beneath the dues when there are no payments to list. */
  emptyState?: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const trimmed = query.trim().toLowerCase();

  const groups = useMemo(() => {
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
  }, [items, trimmed]);

  const dues = useMemo(
    () => (trimmed ? dueItems.filter((d) => d.search.includes(trimmed)) : dueItems),
    [dueItems, trimmed],
  );
  const dueTotalMinor = dues.reduce((sum, d) => sum + d.dueMinor, 0);

  const nothingMatches = trimmed !== "" && groups.length === 0 && dues.length === 0;
  const nothingToList = items.length === 0;

  return (
    <div className="flex flex-col gap-6">
      {/* One row: search stretches, the filters keep their own width, and the
          whole thing wraps (rather than squeezing) when the column is narrow.
          Every control is 36px tall so the row reads as one bar; the Select
          trigger is 34px by default, hence the override. */}
      <div className="flex flex-wrap items-center gap-2 [&_[role=combobox]]:min-h-[36px]">
        <label className="flex min-h-[36px] min-w-[140px] flex-[1_1_140px] items-center gap-2.5 border-[1.5px] border-line bg-paper px-3">
          <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute2" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search member or plan"
            aria-label="Search payments and dues on this page"
            className="w-full min-w-0 border-none bg-transparent text-[12.5px] text-ink outline-none placeholder:text-mute2"
          />
        </label>
        {filters}
      </div>

      {dues.length > 0 ? (
        <section className="flex flex-col" aria-label="Pending dues">
          <div className="flex items-center gap-3.5 pb-2.5">
            <h2 className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.14em] text-accent">
              Pending dues · {dues.length} {dues.length === 1 ? "member" : "members"}
            </h2>
            <span className="h-px flex-1 bg-accent/30" aria-hidden />
            <span className="whitespace-nowrap text-[11.5px] font-bold tabular-nums text-accent">
              {formatMinor(dueTotalMinor, dues[0].currency)}
            </span>
          </div>
          <div className="border-[1.5px] border-accent/40 bg-accent/[0.06]">
            {dues.map((item) => (
              <div key={item.id}>{item.node}</div>
            ))}
          </div>
          <p className="pt-2 text-[10.5px] text-mute">Unpaid membership balances — shown whatever date range is selected.</p>
        </section>
      ) : null}

      {nothingMatches ? (
        <EmptyState title="No matches" body={`Nothing on this page matches “${query.trim()}”.`} />
      ) : nothingToList ? (
        emptyState ?? null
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
