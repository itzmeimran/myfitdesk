"use client";

import { useEffect, useRef, useState } from "react";
import { FilterIcon, ConfirmIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { ACTIVITY_FILTER_OPTIONS, type ActivityFilter } from "@/features/notifications/categories";

/**
 * A single compact "Filter" popover, matching the app's own established
 * shape for this (ReportTable's date-range Filters button) — one trigger,
 * an accent dot when something other than "All" is active, a small
 * absolutely-positioned panel that closes on an outside click. Deliberately
 * not a row of chips across the screen (requirement: keep this compact).
 */
export function NotificationFilterMenu({
  value,
  onChange,
}: {
  value: ActivityFilter;
  onChange: (value: ActivityFilter) => void;
}) {
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const active = value !== "all";
  const activeLabel = ACTIVITY_FILTER_OPTIONS.find((o) => o.value === value)?.label ?? "All";

  return (
    <div className="relative flex-shrink-0" ref={popoverRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={active ? `Filter: ${activeLabel}` : "Filter notifications"}
        className={`flex min-h-[42px] items-center gap-2 border-[1.5px] px-3 text-[12.5px] font-bold transition-colors ${
          active ? "border-ink bg-sand/50 text-ink" : "border-line text-mute hover:border-ink hover:text-ink"
        }`}
      >
        <FilterIcon size={ICON_SIZE.button} aria-hidden />
        <span className="hidden sm:inline">{active ? activeLabel : "Filter"}</span>
        {active ? <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" aria-hidden /> : null}
      </button>

      {open ? (
        <div className="absolute right-0 top-[calc(100%+6px)] z-10 flex w-[190px] flex-col border-[1.5px] border-ink bg-paper shadow-[0_10px_30px_rgba(20,14,10,0.18)]">
          {ACTIVITY_FILTER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
              className={`flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5 text-left text-[12.5px] font-bold last:border-b-0 transition-colors hover:bg-sand/50 ${
                option.value === value ? "text-ink" : "text-mute"
              }`}
            >
              {option.label}
              {option.value === value ? <ConfirmIcon size={13} aria-hidden className="text-accent" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
