/**
 * One numbered band of the Broadcast workspace. Sections are separated by a
 * rule and whitespace, not boxed into cards — the page is meant to read as one
 * continuous flow (who → what → when → what happened), and a stack of
 * bordered panels would turn it back into a dashboard.
 */
export function WorkspaceSection({
  id,
  step,
  title,
  description,
  children,
}: {
  id: string;
  step: number;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex scroll-mt-16 flex-col gap-6 border-t-[1.5px] border-line pt-9 first:border-t-0 first:pt-0"
    >
      <header className="flex items-start gap-4">
        <span aria-hidden className="pt-1.5 font-display text-[12px] tabular-nums text-mute3">
          {String(step).padStart(2, "0")}
        </span>
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="font-display text-[22px] leading-tight tracking-[-0.025em]">
            {title}
          </h2>
          <p className="mt-1.5 max-w-[58ch] text-[12.5px] leading-relaxed text-mute">{description}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

/** The small uppercase caption above a field or a group of fields. */
export function FieldLabel({
  htmlFor,
  children,
  hint,
}: {
  htmlFor?: string;
  children: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <label htmlFor={htmlFor} className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">
        {children}
      </label>
      {hint ? <span className="text-[11px] text-mute">{hint}</span> : null}
    </div>
  );
}

/** Text input styling shared by the broadcast forms (matches the app's inputs). */
export const INPUT_CLASS =
  "min-h-[42px] w-full border-[1.5px] border-line bg-paper px-3 text-[13px] text-ink outline-none transition-colors placeholder:text-mute2 hover:border-mute3 focus:border-ink disabled:opacity-60";
