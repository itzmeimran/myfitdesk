export type ClockTime = { hour: string; minute: string; pm: boolean };

export function clockTime(value: string): ClockTime {
  const [hour, minute] = value.split(":");
  return { hour: String(Number(hour) % 12 || 12).padStart(2, "0"), minute, pm: Number(hour) >= 12 };
}

export function timeValue(time: ClockTime) {
  if (!/^\d{1,2}$/.test(time.hour) || +time.hour < 1 || +time.hour > 12 ||
      !/^\d{1,2}$/.test(time.minute) || +time.minute > 59) return "";
  return String(+time.hour % 12 + (time.pm ? 12 : 0)).padStart(2, "0") + ":" + time.minute.padStart(2, "0");
}

export function ScheduleTimeField({ label, value, change }: { label: string; value: ClockTime; change: (time: ClockTime) => void }) {
  return <fieldset className="min-w-0">
    <legend className="mb-2 text-sm font-semibold">{label}</legend>
    <div className="flex h-12 items-center justify-center border border-mute bg-paper focus-within:border-accent">
      {(["hour", "minute"] as const).map(part => <span className="inline-flex items-center" key={part}>
        {part === "minute" && ":"}
        <input aria-label={`${label} ${part}`} inputMode="numeric" maxLength={2} value={value[part]} onFocus={event => event.target.select()}
          onChange={event => change({ ...value, [part]: event.target.value.replace(/\D/g, "") })}
          onBlur={() => { if (value[part]) change({ ...value, [part]: value[part].padStart(2, "0") }); }}
          className="w-[2.3ch] text-center font-semibold tabular-nums" />
      </span>)}
      <button type="button" aria-label={`${label}, ${value.pm ? "PM" : "AM"}. Switch period`} onClick={() => change({ ...value, pm: !value.pm })}
        className="ml-1 h-full px-1 text-xs font-bold text-accent">{value.pm ? "PM" : "AM"}</button>
    </div>
  </fieldset>;
}
