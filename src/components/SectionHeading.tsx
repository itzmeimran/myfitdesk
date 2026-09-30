/**
 * The label / rule / trailing-slot row the imported designs use to separate
 * the bands of a screen ("TRADING ──── SEPTEMBER 2026", "WHERE IT WENT ────
 * Share of total"). The Financial Reports screens already rendered this shape
 * inline in two places; this is that same markup, in one place.
 *
 * `badge` is the filled highlight chip, `note` the quiet right-aligned text,
 * and `action` an arbitrary node (a button) — at most one is normally passed.
 */
export function SectionHeading({
  label,
  badge,
  note,
  action,
}: {
  label: string;
  badge?: React.ReactNode;
  note?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3.5">
      <h2 className="min-w-0 text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">{label}</h2>
      <span className="h-px min-w-3 flex-1 bg-line" aria-hidden />
      {badge ? (
        <span className="whitespace-nowrap bg-hi px-2.5 py-1 text-[10.5px] font-bold text-ink">{badge}</span>
      ) : null}
      {note ? <span className="whitespace-nowrap text-[11px] font-bold text-mute">{note}</span> : null}
      {action}
    </div>
  );
}
