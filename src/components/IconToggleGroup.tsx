"use client";

import { useRef } from "react";
import type { IconType } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export type IconToggleOption = {
  value: string;
  /** Names the option for screen readers and the hover tooltip — there is no
   * visible text, so this is the only label it has. */
  label: string;
  icon: IconType;
};

/**
 * A small set of mutually exclusive, icon-only choices (list / card view).
 * Exactly one is active at a time and shown as the ink block; each segment is
 * a 44px square so it stays a proper touch target on a phone. Arrow keys /
 * Home / End move the selection, as a real radio group does.
 *
 * The labelled sibling is `SegmentedControl`; use this one only where the
 * icons are unambiguous on their own.
 */
export function IconToggleGroup({
  options,
  value,
  onChange,
  "aria-label": ariaLabel,
  className = "",
}: {
  options: readonly IconToggleOption[];
  value: string;
  onChange: (next: string) => void;
  "aria-label": string;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = Math.max(0, options.findIndex((o) => o.value === value));

  function move(to: number) {
    const next = (to + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`relative inline-grid flex-shrink-0 auto-cols-[44px] grid-flow-col border-[1.5px] border-line bg-paper ${className}`}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 bg-ink transition-transform duration-200 ease-out"
        style={{ width: `${100 / options.length}%`, transform: `translateX(${selected * 100}%)` }}
      />
      {options.map((option, index) => {
        const active = index === selected;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.label}
            title={option.label}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                move(index + 1);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                move(index - 1);
              } else if (event.key === "Home") {
                event.preventDefault();
                move(0);
              } else if (event.key === "End") {
                event.preventDefault();
                move(options.length - 1);
              }
            }}
            className={`relative z-10 flex h-[42px] items-center justify-center transition-colors duration-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
              active ? "text-paper" : "text-mute hover:text-ink"
            }`}
          >
            <Icon size={ICON_SIZE.nav} aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
