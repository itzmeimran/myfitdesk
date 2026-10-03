"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { todayIsoDate } from "@/core/dates/add-days";
import { CalendarIcon, NextPageIcon, PrevPageIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/**
 * A compact single-day picker drawn entirely with the app's Clay & Rust
 * tokens. Native date inputs hand their popup to the operating system, so
 * their calendar cannot match the rest of the product; this component keeps
 * the trigger, month navigation, day grid and focus states in one visual
 * language while retaining real buttons and date semantics for assistive
 * technology.
 */
export function DatePicker({
  value: controlledValue,
  defaultValue = "",
  name,
  required,
  onChange,
  min,
  max,
  today,
  disabled = false,
  ariaLabel = "Choose date",
  placeholder = "Select date",
  align = "left",
  openUp = false,
  size = "compact",
  className = "",
}: {
  /** ISO `YYYY-MM-DD`, or "" for "nothing chosen yet". */
  value?: string;
  defaultValue?: string;
  name?: string;
  required?: boolean;
  onChange?: (date: string) => void;
  min?: string;
  max?: string;
  today?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** Shown in the trigger while `value` is empty. */
  placeholder?: string;
  /** Which edge of the trigger the calendar lines up with — use "right" for a
   * picker that sits near the right edge of the screen so the popup opens
   * back over the page instead of off it. */
  align?: "left" | "right";
  /** Open the calendar above the trigger — for a picker near the bottom of a
   * scrolling sheet, where a downward popup would grow the sheet's own
   * scroll area instead of floating over it. */
  openUp?: boolean;
  /** `compact` is the toolbar height (36px); `field` matches a form field
   * (`Select`'s default, 42px) so the two line up side by side. */
  size?: "compact" | "field";
  className?: string;
}) {
  const [innerValue, setInnerValue] = useState(defaultValue);
  const value = controlledValue ?? innerValue;
  const inputRef = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);
  function change(date: string) {
    setInvalid(false);
    if (controlledValue === undefined) setInnerValue(date);
    onChange?.(date);
  }
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form || controlledValue !== undefined) return;
    const reset = () => { setInnerValue(defaultValue); setInvalid(false); setOpen(false); };
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [controlledValue, defaultValue]);
  useEffect(() => {
    const invalid = Boolean(value && ((min && value < min) || (max && value > max)));
    inputRef.current?.setCustomValidity(invalid ? "Choose a date within the allowed range." : "");
  }, [value, min, max]);
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => initialMonth(value, today));
  const wrapRef = useRef<HTMLDivElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);
  const place = useCallback(() => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(304, window.innerWidth - 32);
    const below = window.innerHeight - rect.bottom - 16;
    const above = rect.top - 16;
    const up = openUp || (below < 360 && above > below);
    setPosition({ left: Math.max(16, Math.min(rect.left + (align === "right" ? rect.width - width : 0), window.innerWidth - width - 16)), width,
      ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }), maxHeight: Math.max(120, up ? above : below) });
  }, [align, openUp]);
  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node) && !calendarRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        wrapRef.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  function toggle() {
    setOpen((current) => {
      if (!current) setViewMonth(initialMonth(value, today));
      return !current;
    });
  }

  const monthCells = buildMonthCells(viewMonth);
  const prevMonth = shiftMonth(viewMonth, -1);
  const nextMonth = shiftMonth(viewMonth, 1);
  const prevDisabled = Boolean(min && prevMonth < min.slice(0, 7));
  const nextDisabled = Boolean(max && nextMonth > max.slice(0, 7));

  return (
    <div ref={wrapRef} className={`relative min-w-0 normal-case tracking-normal ${className}`}>
      {name || required ? <input ref={inputRef} type="text" name={name} value={value} onChange={() => {}} required={required} disabled={disabled} tabIndex={-1} aria-label={ariaLabel} className="sr-only" onInvalid={(event) => { event.preventDefault(); setInvalid(true); setOpen(true); wrapRef.current?.querySelector("button")?.focus(); }} /> : null}
      <button
        type="button"
        disabled={disabled}
        aria-label={value ? `${ariaLabel}: ${formatFullDate(value)}` : `${ariaLabel}: no date selected`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={invalid || undefined}
        onClick={toggle}
        className={`flex w-full min-w-0 items-center gap-2 border-[1.5px] bg-paper text-left transition-colors ${
          size === "field" ? "min-h-[42px] px-3" : "min-h-[36px] px-2.5"
        } hover:border-ink focus-visible:border-ink focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 ${
          invalid ? "border-accent" : open ? "border-ink" : "border-line"
        }`}
      >
        <CalendarIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
        <span
          className={`min-w-0 flex-1 truncate font-semibold ${size === "field" ? "text-[13px]" : "text-[11.5px]"} ${value ? "text-ink" : "text-mute2"}`}
        >
          {value ? formatTriggerDate(value) : placeholder}
        </span>
      </button>
      {invalid ? <p role="alert" className="mt-1 text-[12px] text-accent">{value ? "Choose a date within the allowed range." : "Choose a date."}</p> : null}

      {open && position ? createPortal(
        <div
          data-form-control-popup=""
          ref={calendarRef}
          role="dialog"
          aria-label={ariaLabel}
          style={position}
          className="fade-in fixed z-[100] overflow-y-auto border-[1.5px] border-ink bg-paper p-3 shadow-[0_12px_34px_rgba(20,14,10,0.2)]"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <button
              type="button"
              disabled={prevDisabled}
              onClick={() => setViewMonth(prevMonth)}
              aria-label="Previous month"
              className="press-scale flex h-8 w-8 items-center justify-center border-[1.5px] border-line text-mute transition-colors hover:border-ink hover:text-ink disabled:pointer-events-none disabled:opacity-30"
            >
              <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
            </button>
            <span className="font-display text-[14px] tracking-[-0.02em]">{formatMonth(viewMonth)}</span>
            <button
              type="button"
              disabled={nextDisabled}
              onClick={() => setViewMonth(nextMonth)}
              aria-label="Next month"
              className="press-scale flex h-8 w-8 items-center justify-center border-[1.5px] border-line text-mute transition-colors hover:border-ink hover:text-ink disabled:pointer-events-none disabled:opacity-30"
            >
              <NextPageIcon size={ICON_SIZE.button} aria-hidden />
            </button>
          </div>

          <div className="grid grid-cols-7 border-b border-line pb-1.5" aria-hidden>
            {WEEKDAYS.map((day) => (
              <span key={day} className="text-center text-[8.5px] font-bold uppercase tracking-[0.08em] text-mute2">
                {day}
              </span>
            ))}
          </div>

          <div className="mt-1.5 grid grid-cols-7 gap-0.5" role="grid">
            {monthCells.map((cell, index) => {
              if (!cell) return <span key={`blank-${index}`} aria-hidden className="h-8" />;
              const isSelected = cell === value;
              const isToday = cell === today;
              const isDisabled = Boolean((max && cell > max) || (min && cell < min));
              return (
                <button
                  key={cell}
                  type="button"
                  role="gridcell"
                  disabled={isDisabled}
                  aria-label={formatFullDate(cell)}
                  aria-selected={isSelected}
                  aria-current={isToday ? "date" : undefined}
                  onClick={() => {
                    change(cell);
                    setOpen(false);
                  }}
                  className={`flex h-8 items-center justify-center text-[11px] font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink ${
                    isSelected
                      ? "bg-ink text-paper"
                      : isToday
                        ? "border-[1.5px] border-accent text-accent hover:bg-accent/8"
                        : "text-ink hover:bg-sand"
                  } disabled:pointer-events-none disabled:text-mute3/35`}
                >
                  {Number(cell.slice(-2))}
                </button>
              );
            })}
          </div>

          {!required && value ? <button type="button" onClick={() => { change(""); setOpen(false); }} className="mt-2 min-h-[36px] text-[12px] font-bold text-mute underline">Clear date</button> : null}
          {today ? (
            <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2.5">
              <span className="text-[9.5px] text-mute">Dates use your gym timezone</span>
              <button
                type="button"
                disabled={value === today || Boolean((max && today > max) || (min && today < min))}
                onClick={() => {
                  change(today);
                  setOpen(false);
                }}
                className="text-[10.5px] font-bold text-accent hover:underline disabled:pointer-events-none disabled:text-mute3"
              >
                Today
              </button>
            </div>
          ) : null}
        </div>, document.body
      ) : null}
    </div>
  );
}

/** The month the calendar opens on: the chosen date's, else today's, else the
 * current month — never an empty string, which would render "Invalid Date". */
function initialMonth(value: string, today?: string): string {
  return (value || today || todayIsoDate()).slice(0, 7);
}

function buildMonthCells(monthIso: string): Array<string | null> {
  const [year, month] = monthIso.split("-").map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mondayFirstOffset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const cells: Array<string | null> = Array.from({ length: mondayFirstOffset }, () => null);
  for (let day = 1; day <= days; day += 1) {
    cells.push(`${monthIso}-${String(day).padStart(2, "0")}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function shiftMonth(monthIso: string, amount: number): string {
  const [year, month] = monthIso.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + amount, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatMonth(monthIso: string): string {
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${monthIso}-01T12:00:00.000Z`),
  );
}

function formatTriggerDate(dateIso: string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${dateIso}T12:00:00.000Z`),
  );
}

function formatFullDate(dateIso: string): string {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${dateIso}T12:00:00.000Z`));
}
