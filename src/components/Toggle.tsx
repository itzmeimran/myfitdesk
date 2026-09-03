"use client";

/**
 * Accessible on/off switch — replaces the two ad-hoc patterns previously
 * duplicated across the app (a bare checkbox in ReminderPreferencesForm,
 * and a hand-rolled segmented ON/OFF button pair duplicated twice in
 * AddMemberWizard). Real `role="switch"`, keyboard-operable (native
 * `<button>` already gets Enter/Space for free), and the entire
 * label+control area is one click target — not just a small thumb.
 */
export function Toggle({
  checked,
  onChange,
  label,
  hint,
  name,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  hint?: string;
  /** When set, also renders a hidden input so this can submit inside a
   * plain `<form action>` (value "on"/"" ), not just controlled state. */
  name?: string;
  disabled?: boolean;
}) {
  const control = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ?? undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`press-scale relative h-7 w-12 flex-shrink-0 border-[1.5px] transition-colors disabled:pointer-events-none disabled:opacity-60 ${
        checked ? "border-ink bg-ink" : "border-line bg-paper"
      }`}
    >
      <span
        className={`absolute top-1/2 h-4 w-4 -translate-y-1/2 bg-hi transition-[left] duration-150 ${
          checked ? "left-[26px]" : "left-1"
        }`}
      />
    </button>
  );

  if (name) {
    // Mirrors a real checkbox's semantics for a plain form submit: present
    // (any value) when on, absent when off.
    return (
      <label className="flex cursor-pointer items-center justify-between gap-3">
        {(label || hint) && (
          <span className="flex flex-col gap-0.5">
            {label ? <span className="text-[13px] font-bold">{label}</span> : null}
            {hint ? <span className="text-[10.5px] text-mute">{hint}</span> : null}
          </span>
        )}
        {checked ? <input type="hidden" name={name} value="on" /> : null}
        {control}
      </label>
    );
  }

  if (!label && !hint) return control;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 text-left disabled:pointer-events-none disabled:opacity-60"
    >
      <span className="flex flex-col gap-0.5">
        {label ? <span className="text-[13px] font-bold">{label}</span> : null}
        {hint ? <span className="text-[10.5px] text-mute">{hint}</span> : null}
      </span>
      <span
        role="switch"
        aria-checked={checked}
        className={`press-scale relative h-7 w-12 flex-shrink-0 border-[1.5px] transition-colors ${
          checked ? "border-ink bg-ink" : "border-line bg-paper"
        }`}
      >
        <span
          className={`absolute top-1/2 h-4 w-4 -translate-y-1/2 bg-hi transition-[left] duration-150 ${
            checked ? "left-[26px]" : "left-1"
          }`}
        />
      </span>
    </button>
  );
}
