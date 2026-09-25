"use client";

import { useEffect, useRef, useState } from "react";
import { PendingLink } from "@/components/NavigationPending";
import { CalendarIcon, PrevPageIcon, NextPageIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { shiftMonthIso, monthLabelFromIso } from "@/core/dates/month";

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A "‹ September 2026 ›" month stepper, built on the app's own theme rather
 * than a native `<input type="month">` (whose picker UI is OS-drawn and
 * ignores every design token this app has) — same reasoning `Select.tsx`
 * documents for replacing the native `<select>`.
 *
 * The arrows step one month at a time; the label itself opens a compact
 * year + 12-month grid for jumping further in one action. Every control here
 * is a real link, so the picked month is linkable and back-button-able like
 * every other filter in this app — this mirrors the "period switch lives in
 * the URL" rule Financial Reports' PeriodSelector and the old Expenses
 * month/all-time toggle both already followed.
 *
 * `hrefBase` is a plain string (e.g. `"?branch=abc123"`), not a
 * URL-building function — this is a Client Component and its caller is a
 * Server Component page, and a function can't cross that boundary (React
 * refuses to serialize it: "Functions cannot be passed directly to Client
 * Components"). The href for a given month is built here, internally, as
 * `${hrefBase}&month=${monthIso}`.
 */
export function MonthNav({
  monthIso,
  maxMonthIso,
  hrefBase,
  ariaLabel = "Month",
  className = "",
}: {
  /** The active month, `"YYYY-MM"`. */
  monthIso: string;
  /** The latest month that can be navigated to — the arrow and the grid
   * both refuse anything after it, so a gym can't "browse" months that
   * haven't happened yet. */
  maxMonthIso: string;
  /** The URL up to (not including) the `&month=` this component appends —
   * e.g. `"?branch=abc123"`. */
  hrefBase: string;
  ariaLabel?: string;
  className?: string;
}) {
  const hrefForMonth = (m: string) => `${hrefBase}&month=${m}`;
  const [open, setOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => Number(monthIso.slice(0, 4)));
  const wrapRef = useRef<HTMLDivElement>(null);

  // Re-syncs the grid's year to wherever the stepper currently is each time
  // the popover is opened, rather than remembering wherever it was last
  // left — set on the click that opens it, not in an effect, since this is
  // an event response (a user action), not a sync-to-external-state need.
  function toggleOpen() {
    setOpen((o) => {
      if (!o) setPickerYear(Number(monthIso.slice(0, 4)));
      return !o;
    });
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const prevIso = shiftMonthIso(monthIso, -1);
  const nextIso = shiftMonthIso(monthIso, 1);
  const nextDisabled = nextIso > maxMonthIso;
  const maxYear = Number(maxMonthIso.slice(0, 4));

  return (
    <div ref={wrapRef} className={`relative flex min-h-[44px] flex-1 border-[1.5px] border-line sm:flex-none ${className}`}>
      <PendingLink
        href={hrefForMonth(prevIso)}
        onClick={() => setOpen(false)}
        aria-label={`Previous month — ${monthLabelFromIso(prevIso)}`}
        className="flex w-10 flex-shrink-0 items-center justify-center border-r-[1.5px] border-line text-mute transition-colors hover:bg-sand hover:text-ink"
      >
        <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
      </PendingLink>

      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`${ariaLabel}: ${monthLabelFromIso(monthIso)}. Choose a month.`}
        className="flex min-w-0 flex-1 items-center justify-center gap-1.5 px-2 text-[12.5px] font-bold text-ink transition-colors hover:bg-sand"
      >
        <CalendarIcon size={14} className="flex-shrink-0 text-mute2" aria-hidden />
        <span className="truncate">{monthLabelFromIso(monthIso)}</span>
      </button>

      {nextDisabled ? (
        <span
          aria-hidden
          className="flex w-10 flex-shrink-0 items-center justify-center border-l-[1.5px] border-line text-mute3/40"
        >
          <NextPageIcon size={ICON_SIZE.button} />
        </span>
      ) : (
        <PendingLink
          href={hrefForMonth(nextIso)}
          onClick={() => setOpen(false)}
          aria-label={`Next month — ${monthLabelFromIso(nextIso)}`}
          className="flex w-10 flex-shrink-0 items-center justify-center border-l-[1.5px] border-line text-mute transition-colors hover:bg-sand hover:text-ink"
        >
          <NextPageIcon size={ICON_SIZE.button} aria-hidden />
        </PendingLink>
      )}

      {open ? (
        <div
          role="dialog"
          aria-label="Choose a month"
          className="fade-in absolute right-0 top-[calc(100%+6px)] z-20 w-[260px] border-[1.5px] border-ink bg-paper p-3.5 shadow-[0_10px_30px_rgba(20,14,10,0.18)]"
        >
          <div className="mb-3 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setPickerYear((y) => y - 1)}
              aria-label="Previous year"
              className="flex h-8 w-8 items-center justify-center text-mute transition-colors hover:text-ink"
            >
              <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
            </button>
            <span className="font-display text-[15px] tracking-[-0.02em]">{pickerYear}</span>
            <button
              type="button"
              onClick={() => setPickerYear((y) => y + 1)}
              disabled={pickerYear >= maxYear}
              aria-label="Next year"
              className="flex h-8 w-8 items-center justify-center text-mute transition-colors hover:text-ink disabled:opacity-30 disabled:hover:text-mute"
            >
              <NextPageIcon size={ICON_SIZE.button} aria-hidden />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTH_SHORT.map((label, i) => {
              const cellIso = `${pickerYear}-${String(i + 1).padStart(2, "0")}`;
              const isFuture = cellIso > maxMonthIso;
              const isSelected = cellIso === monthIso;
              if (isFuture) {
                return (
                  <span
                    key={label}
                    aria-hidden
                    className="flex h-9 items-center justify-center text-[12px] text-mute3/40"
                  >
                    {label}
                  </span>
                );
              }
              return (
                <PendingLink
                  key={label}
                  href={hrefForMonth(cellIso)}
                  onClick={() => setOpen(false)}
                  aria-current={isSelected ? "true" : undefined}
                  className={`flex h-9 items-center justify-center text-[12px] font-bold transition-colors ${
                    isSelected ? "bg-ink text-paper" : "text-ink hover:bg-sand"
                  }`}
                >
                  {label}
                </PendingLink>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
