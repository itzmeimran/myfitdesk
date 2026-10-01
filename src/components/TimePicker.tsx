"use client";

import { Select } from "@/components/Select";

const HOURS = Array.from({ length: 12 }, (_, i) => {
  const hour = i + 1;
  return { value: String(hour), label: String(hour).padStart(2, "0") };
});
const MINUTES = Array.from({ length: 12 }, (_, i) => {
  const minute = i * 5;
  return { value: String(minute), label: String(minute).padStart(2, "0") };
});
const PERIODS = [
  { value: "AM", label: "AM" },
  { value: "PM", label: "PM" },
];

function parse(value: string): { hour: number; minute: number; period: "AM" | "PM" } {
  const [h, m] = /^\d{2}:\d{2}$/.test(value) ? value.split(":").map(Number) : [9, 0];
  return { hour: h % 12 === 0 ? 12 : h % 12, minute: m, period: h >= 12 ? "PM" : "AM" };
}

function build(hour: number, minute: number, period: "AM" | "PM"): string {
  const h24 = (hour % 12) + (period === "PM" ? 12 : 0);
  return `${String(h24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * A time-of-day field made of the app's own `Select`, so it matches the date
 * picker and every dropdown beside it instead of handing the choice to the
 * operating system's native time control (which can't be styled and looks
 * different on every device). The value is a 24-hour "HH:MM" string — what
 * the scheduling code already works in — shown as 12-hour hour / minute / AM-PM.
 * Minutes step in fives, which is how people say a send time.
 */
export function TimePicker({
  value,
  onChange,
  disabled,
  ariaLabel = "Time",
}: {
  /** "HH:MM", 24-hour. */
  value: string;
  onChange: (time: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const { hour, minute, period } = parse(value);
  // A minute that isn't a multiple of five can't come from this control but
  // could arrive as a default; keep it selectable rather than showing blank.
  const minuteOptions = MINUTES.some((o) => o.value === String(minute))
    ? MINUTES
    : [...MINUTES, { value: String(minute), label: String(minute).padStart(2, "0") }].sort(
        (a, b) => Number(a.value) - Number(b.value),
      );

  return (
    <div role="group" aria-label={ariaLabel} className="grid grid-cols-[1fr_1fr_88px] gap-2">
      <Select
        aria-label={`${ariaLabel}: hour`}
        options={HOURS}
        value={String(hour)}
        disabled={disabled}
        onChange={(next) => onChange(build(Number(next), minute, period))}
      />
      <Select
        aria-label={`${ariaLabel}: minute`}
        options={minuteOptions}
        value={String(minute)}
        disabled={disabled}
        onChange={(next) => onChange(build(hour, Number(next), period))}
      />
      <Select
        aria-label={`${ariaLabel}: AM or PM`}
        options={PERIODS}
        value={period}
        disabled={disabled}
        onChange={(next) => onChange(build(hour, minute, next as "AM" | "PM"))}
      />
    </div>
  );
}
