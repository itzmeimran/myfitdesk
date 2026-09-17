/**
 * The imported Operations design's screen header: a small tracked eyebrow, a
 * large display title, a one-line summary of what is on the screen, and the
 * screen's own actions pushed to the right (wrapping beneath the title on a
 * phone rather than squeezing it).
 *
 * Server-safe — no client hooks — so a Server Component page can render it
 * directly and pass a Client Component sheet trigger in as `actions`.
 */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow: string;
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="flex min-w-0 flex-col">
        <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-mute2">{eyebrow}</span>
        <h1 className="mt-2 font-display text-[26px] leading-[1.05] tracking-[-0.025em] md:text-[34px]">
          {title}
        </h1>
        {subtitle ? <p className="mt-2 text-[12.5px] leading-relaxed text-mute">{subtitle}</p> : null}
      </div>
      {actions ? (
        // ml-auto (not just the parent's justify-between) so the actions
        // stay pinned to the right edge even when they wrap onto their own
        // line below the title on a narrow/mobile viewport — a lone
        // flex-wrap line with justify-between otherwise settles at the
        // start, which is what left-aligned "Add payment"/"Export" on
        // mobile.
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2.5">{actions}</div>
      ) : null}
    </div>
  );
}
