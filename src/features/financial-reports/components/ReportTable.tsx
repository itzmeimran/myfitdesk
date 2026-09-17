"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationPending } from "@/components/NavigationPending";
import { SearchIcon, PrevPageIcon, NextPageIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { ReportTableColumn, ReportTableData } from "../types";

/**
 * The one table renderer every non-Revenue-Report report shares.
 *
 * Search and the date filter are both client-side over the rows already on
 * screen, not a second server round trip — the underlying list is either
 * small enough to show in one page, or already DB-paginated (`pagination`,
 * a real Previous/Next control that reads/writes `?page=`/`?pageSize=` and
 * preserves every other search param, rendered whenever the table has real
 * columns — even a one-page list, matching the imported design, which shows
 * this control on every table regardless of size). Sorting re-orders the
 * rows already on screen by their displayed values (currency/number-aware),
 * so it never disagrees with what's printed in the cell.
 */
export function ReportTable({ data }: { data: ReportTableData }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const popoverRef = useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const searched = q
    ? data.rows.filter((row) => Object.values(row).some((v) => v.toLowerCase().includes(q)))
    : data.rows;

  const dateFiltered = useMemo(() => {
    if (!data.dateColumnKey || (!dateFrom && !dateTo)) return searched;
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : -Infinity;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : Infinity;
    return searched.filter((row) => {
      const raw = row[data.dateColumnKey as string];
      const t = raw ? new Date(raw).getTime() : NaN;
      if (Number.isNaN(t)) return true; // don't hide a row we can't parse
      return t >= fromTime && t <= toTime;
    });
  }, [searched, data.dateColumnKey, dateFrom, dateTo]);

  const filteredRows = useMemo(() => {
    if (!sort) return dateFiltered;
    const copy = [...dateFiltered];
    copy.sort((a, b) => compareCells(a[sort.key], b[sort.key], sort.key === data.dateColumnKey));
    if (sort.dir === "desc") copy.reverse();
    return copy;
  }, [dateFiltered, sort, data.dateColumnKey]);

  useEffect(() => {
    if (!filtersOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [filtersOpen]);

  const toggleSort = (key: string) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: "asc" };
      if (prev.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  };

  const dateFilterActive = Boolean(dateFrom || dateTo);
  const hasRows = data.columns.length > 0 && data.rows.length > 0;

  // The table wrapper below is `overflow-x-auto` at 560px min-width — on a
  // phone that's *always* wider than the viewport, so every report table is
  // horizontally scrollable there. The app hides scrollbars everywhere
  // (globals.css), so with no other cue the cut-off last column reads as a
  // layout bug rather than "swipe for more" — confirmed by screenshot: the
  // amount column was sliced mid-digit with nothing suggesting more was
  // there. These two edge fades (plus a chevron) make the scrollability
  // visible, and clear themselves once you've actually scrolled that way.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({ left: false, right: false });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      setScrollState({
        left: el.scrollLeft > 4,
        right: el.scrollWidth - el.clientWidth - el.scrollLeft > 4,
      });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [filteredRows]);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-[17px] tracking-[-0.01em]">{data.title}</h2>
          {data.note ? <p className="mt-1 text-[12px] text-mute">{data.note}</p> : null}
        </div>
        {hasRows ? (
          <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 border-[1.5px] border-line bg-paper px-3 py-2 text-mute focus-within:border-ink">
              <SearchIcon size={ICON_SIZE.button} aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={data.searchPlaceholder}
                className="w-[150px] border-0 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-mute sm:w-[170px]"
              />
            </label>
            {/* The column-header sort buttons live inside the table, which is
                replaced by a card list below `sm` — this is that
                functionality's mobile home, driving the exact same `sort`
                state so switching to a wider screen shows the same order. */}
            <div className="flex items-center gap-1.5 sm:hidden">
              <label className="sr-only" htmlFor="report-table-mobile-sort">
                Sort by
              </label>
              <select
                id="report-table-mobile-sort"
                value={sort?.key ?? ""}
                onChange={(e) => {
                  const key = e.target.value;
                  setSort(key ? { key, dir: "asc" } : null);
                }}
                className="min-h-[38px] max-w-[130px] border-[1.5px] border-line bg-paper px-2 text-[12px] font-bold text-mute focus:border-ink focus:outline-none"
              >
                <option value="">Sort by…</option>
                {data.columns
                  .filter((c) => c.label)
                  .map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
              </select>
              {sort ? (
                <button
                  type="button"
                  onClick={() => setSort((s) => (s ? { ...s, dir: s.dir === "asc" ? "desc" : "asc" } : s))}
                  aria-label={sort.dir === "asc" ? "Switch to descending" : "Switch to ascending"}
                  className="flex min-h-[38px] min-w-[38px] flex-shrink-0 items-center justify-center border-[1.5px] border-line text-mute hover:border-ink hover:text-ink"
                >
                  <SortGlyph active dir={sort.dir} />
                </button>
              ) : null}
            </div>
            {data.dateColumnKey ? (
              <div className="relative" ref={popoverRef}>
                <button
                  type="button"
                  onClick={() => setFiltersOpen((o) => !o)}
                  aria-expanded={filtersOpen}
                  className={`flex min-h-[38px] items-center gap-2 border-[1.5px] px-3 text-[12.5px] font-bold transition-colors ${
                    dateFilterActive ? "border-ink bg-sand/50 text-ink" : "border-line text-mute hover:border-ink hover:text-ink"
                  }`}
                >
                  <FunnelIcon />
                  <span className="hidden sm:inline">Filters</span>
                  {dateFilterActive ? <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden /> : null}
                </button>
                {filtersOpen ? (
                  <div className="absolute right-0 top-[calc(100%+6px)] z-10 flex w-[min(280px,80vw)] flex-col gap-3 border-[1.5px] border-ink bg-paper p-3.5 shadow-[0_10px_30px_rgba(20,14,10,0.18)]">
                    <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute">
                      Filter by date
                    </span>
                    <div className="flex items-end gap-2.5">
                      <label className="flex flex-1 flex-col gap-1">
                        <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">From</span>
                        <input
                          type="date"
                          value={dateFrom}
                          onChange={(e) => setDateFrom(e.target.value)}
                          className="min-h-[36px] w-full border-[1.5px] border-line bg-paper px-2 text-[12px] focus:border-ink focus:outline-none"
                        />
                      </label>
                      <label className="flex flex-1 flex-col gap-1">
                        <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">To</span>
                        <input
                          type="date"
                          value={dateTo}
                          onChange={(e) => setDateTo(e.target.value)}
                          className="min-h-[36px] w-full border-[1.5px] border-line bg-paper px-2 text-[12px] focus:border-ink focus:outline-none"
                        />
                      </label>
                    </div>
                    <div className="flex justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDateFrom("");
                          setDateTo("");
                        }}
                        className="text-[11px] font-bold text-mute hover:text-ink"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        onClick={() => setFiltersOpen(false)}
                        className="bg-ink px-3 py-1.5 text-[11px] font-bold text-paper"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="border-[1.5px] border-line bg-paper">
        {!hasRows ? (
          <p className="px-4 py-8 text-center text-[12px] text-mute">{data.emptyMessage}</p>
        ) : filteredRows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[12px] text-mute">No rows match your search or filter.</p>
        ) : (
          <>
            {/* Below `sm`: a stacked card per row — most of these tables are
                3–5 short columns, which a phone-width horizontal scroll
                serves badly (the very thing "controlled horizontal
                scrolling only where it genuinely makes sense" rules out).
                Above `sm`, the real `<table>` below takes over instead. */}
            <div className="flex flex-col divide-y divide-line/70 sm:hidden">
              {filteredRows.map((row, i) => (
                <MobileRow key={i} row={row} columns={data.columns} dateColumnKey={data.dateColumnKey} />
              ))}
            </div>

            {/* `sm` and up: the real table, horizontally scrollable only if
                it genuinely doesn't fit at that width (tablet-narrow). This
                inner wrapper is the positioning context for the edge fades
                below — sized to just the scrollable table, not the
                footer/pager beneath it, so a fade never overlaps that row. */}
            <div className="relative hidden sm:block">
              <div ref={scrollRef} className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse">
                  <thead>
                    <tr className="bg-sand/60">
                      {data.columns.map((c) => {
                        const active = sort?.key === c.key;
                        return (
                          <th
                            key={c.key}
                            scope="col"
                            aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}
                            className={`whitespace-nowrap border-b-[1.5px] border-line px-3 py-2.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute ${
                              c.align === "right" ? "text-right" : "text-left"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleSort(c.key)}
                              className={`inline-flex items-center gap-1 outline-offset-2 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink ${
                                c.align === "right" ? "flex-row-reverse" : ""
                              } ${active ? "text-ink" : ""}`}
                            >
                              {c.label}
                              <SortGlyph active={active} dir={active ? sort!.dir : undefined} />
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((row, i) => (
                      <tr key={i} className="border-b border-line/70 last:border-0 hover:bg-sand/30">
                        {data.columns.map((c) => (
                          <td
                            key={c.key}
                            className={`whitespace-nowrap px-3 py-2.5 text-[12.5px] ${
                              c.align === "right" ? "text-right tabular-nums" : "text-left"
                            }`}
                          >
                            {row[c.key] ?? ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Edge fades + chevron hint, shown only in the direction
                  there's more to see and cleared once you've scrolled that
                  way — see the note above `scrollRef` for why this exists
                  at all. */}
              {scrollState.right ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 right-0 flex w-9 items-center justify-end bg-gradient-to-l from-paper to-transparent pr-1"
                >
                  <NextPageIcon size={14} className="text-mute2" />
                </div>
              ) : null}
              {scrollState.left ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-0 flex w-9 items-center justify-start bg-gradient-to-r from-paper to-transparent pl-1"
                >
                  <PrevPageIcon size={14} className="text-mute2" />
                </div>
              ) : null}
            </div>
          </>
        )}

        {data.footer || data.pagination ? (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t-[1.5px] border-line bg-sand/30 px-3 py-2">
            {data.footer ? <span className="text-[11px] text-mute">{data.footer}</span> : <span />}
            {data.pagination ? <TablePager {...data.pagination} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Parses a formatted display cell back into something comparable: an ISO/
 * human date, a signed money or count value (strips ₹, commas, %, units),
 * or falls back to a case-insensitive string compare. Never mutates the
 * underlying row — sorting is purely a re-order of what's already shown. */
function compareCells(a: string | undefined, b: string | undefined, isDate: boolean): number {
  const av = a ?? "";
  const bv = b ?? "";
  if (isDate) {
    const at = new Date(av).getTime();
    const bt = new Date(bv).getTime();
    if (!Number.isNaN(at) && !Number.isNaN(bt)) return at - bt;
  }
  const an = parseNumeric(av);
  const bn = parseNumeric(bv);
  if (an !== null && bn !== null) return an - bn;
  return av.localeCompare(bv, undefined, { sensitivity: "base" });
}

function parseNumeric(value: string): number | null {
  const negative = /^[−-]/.test(value.trim()) || /^\(.*\)$/.test(value.trim());
  const cleaned = value.replace(/[₹,%()−]/g, "").replace(/[a-zA-Z\s]/g, "").trim();
  if (cleaned === "" || cleaned === "-" || cleaned === "+") return null;
  const n = Number(cleaned);
  if (Number.isNaN(n)) return null;
  return negative ? -Math.abs(n) : n;
}

/**
 * One row, rendered as a card, for the below-`sm` list. The first column is
 * the card's title — except when it's literally the date column (Expense
 * Entries, the Ledger: both lead with `date`), in which case the *second*
 * column reads better as the title (a description/entry line) with the date
 * demoted to a small trailing label, matching how a phone's own
 * transaction-list apps show a dated line item. Every other column renders
 * as a plain label/value pair below — no column is ever dropped, just
 * reflowed, so nothing here loses functionality versus the table it replaces.
 */
function MobileRow({
  row,
  columns,
  dateColumnKey,
}: {
  row: Record<string, string>;
  columns: ReportTableColumn[];
  dateColumnKey?: string;
}) {
  const leadingColumnIsDate = columns.length > 1 && columns[0].key === dateColumnKey;
  const titleColumn = leadingColumnIsDate ? columns[1] : columns[0];
  const dateColumn = leadingColumnIsDate ? columns[0] : null;
  const restColumns = columns.filter((c) => c.key !== titleColumn?.key && c.key !== dateColumn?.key);

  return (
    <div className="flex flex-col gap-2 px-3.5 py-3">
      {titleColumn ? (
        <div className="flex items-start justify-between gap-3">
          <span className="min-w-0 break-words text-[13.5px] font-bold leading-snug text-ink">
            {row[titleColumn.key] ?? ""}
          </span>
          {dateColumn ? (
            <span className="flex-shrink-0 text-[10.5px] text-mute">{row[dateColumn.key] ?? ""}</span>
          ) : null}
        </div>
      ) : null}
      {restColumns.length > 0 ? (
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          {restColumns.map((c) => (
            <div key={c.key} className="flex min-w-0 flex-col gap-0.5">
              {c.label ? (
                <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-mute">{c.label}</span>
              ) : null}
              <span className="break-words text-[12.5px] font-semibold tabular-nums text-ink">
                {row[c.key] ?? ""}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SortGlyph({ active, dir }: { active: boolean; dir?: "asc" | "desc" }) {
  return (
    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" aria-hidden className="flex-shrink-0">
      <path
        d="M7 10l5-5 5 5M7 14l5 5 5-5"
        stroke="currentColor"
        strokeWidth={active ? 3 : 1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={!active ? 0.45 : dir === "asc" ? 1 : 0.35}
      />
      {active ? (
        <path
          d={dir === "asc" ? "M7 10l5-5 5 5" : "M7 14l5 5 5-5"}
          stroke="currentColor"
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
}

function FunnelIcon() {
  return (
    <svg width={ICON_SIZE.button} height={ICON_SIZE.button} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 5h16l-6 7.5V19l-4 2v-8.5L4 5Z"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A real Previous/Next control — reads/writes `?page=`/`?pageSize=`,
 * preserving every other search param, same convention as `MembersPager`.
 * Unlike that component, this one never hides itself below a row-count
 * threshold: the imported design shows this control on every table, and a
 * correctly-disabled button is honest UI, not a fake one. */
function TablePager({
  total,
  page,
  pageSize,
  unit,
}: {
  total: number;
  page: number;
  pageSize: number;
  unit: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { pendingHref, navigate } = useNavigationPending();

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  const hrefFor = (nextPage: number) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("page", String(nextPage));
    return `${pathname}?${params.toString()}`;
  };
  const prevHref = hrefFor(Math.max(1, page - 1));
  const nextHref = hrefFor(Math.min(pages, page + 1));
  // Both buttons lock while any page change is in flight — a second click
  // during the first would just queue another round trip.
  const paging = pendingHref === prevHref || pendingHref === nextHref;

  const buttonClass =
    "flex items-center gap-1.5 border-[1.5px] border-line px-2.5 py-1.5 text-[11.5px] font-bold text-mute transition-colors hover:border-ink hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line disabled:hover:text-mute";

  return (
    <div className="flex items-center gap-2.5">
      <span className="text-[11px] text-mute">
        {from}–{to} of {total} {unit}
      </span>
      <span className="flex gap-1.5">
        <button
          type="button"
          disabled={page <= 1 || paging}
          onClick={() => navigate(prevHref, { scroll: false })}
          className={buttonClass}
        >
          {pendingHref === prevHref ? (
            <SpinnerIcon size={13} className="animate-spin" aria-hidden />
          ) : (
            <PrevPageIcon size={13} aria-hidden />
          )}
          Previous
        </button>
        <button
          type="button"
          disabled={page >= pages || paging}
          onClick={() => navigate(nextHref, { scroll: false })}
          className={buttonClass}
        >
          Next
          {pendingHref === nextHref ? (
            <SpinnerIcon size={13} className="animate-spin" aria-hidden />
          ) : (
            <NextPageIcon size={13} aria-hidden />
          )}
        </button>
      </span>
    </div>
  );
}
