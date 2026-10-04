"use client";

import { useRef } from "react";

export type SegmentOption = { value: string; label: string };

/**
 * A small, fixed set of mutually exclusive choices shown side by side (grace
 * days, week start). Use this instead of a dropdown when there are 2–4 short
 * options and seeing them all at once helps.
 *
 * The selected segment is a single ink block that slides to the new option
 * (transform + colour only, so nothing reflows; reduced-motion collapses it).
 * Segments are equal width — full width on a phone so each is an easy touch
 * target, content-sized from `sm` up. Arrow keys / Home / End move the
 * selection, as a real radio group does.
 *
 * With `name`, the value also submits inside a plain `<form action>`.
 */
export function SegmentedControl({
  options,
  value,
  onChange,
  name,
  "aria-label": ariaLabel,
  disabled,
  className = "",
}: {
  options: readonly SegmentOption[];
  value: string;
  onChange: (next: string) => void;
  name?: string;
  "aria-label": string;
  disabled?: boolean;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  function move(to: number) {
    const next = (to + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`relative grid w-full auto-cols-fr grid-flow-col border-[1.5px] border-line bg-paper sm:w-fit sm:min-w-[260px] ${
        disabled ? "pointer-events-none opacity-60" : ""
      } ${className}`}
    >
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 bg-ink transition-transform duration-200 ease-out"
        style={{
          width: `${100 / options.length}%`,
          transform: `translateX(${selected * 100}%)`,
        }}
      />
      {options.map((option, index) => {
        const active = index === selected;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            disabled={disabled}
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
            className={`relative z-10 min-h-[44px] whitespace-nowrap px-[18px] text-[14px] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
              active ? "text-paper" : "text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
