"use client";

/**
 * The shared body of every error boundary in this app (audit finding H-1).
 *
 * Before this existed there were no `error.tsx` files at all, so every throw
 * in a Server Component or a void server action escaped to Next's default
 * handler — a bare white "Application error: a server-side exception has
 * occurred" page with a digest hash, no branding and no way back. That is
 * what real users hit for all seven of the production error groups.
 *
 * Deliberately plain about what it does and doesn't know: the `digest` is the
 * only thing that ties a user's report to a server log line, so it is shown
 * (small, selectable) rather than hidden. The raw `error.message` is NOT
 * shown — in a production build Next replaces it with a generic string
 * anyway, and where it isn't replaced it tends to be a PostgREST sentence
 * that means nothing to a gym owner.
 */

import Link from "next/link";

export function ErrorState({
  title,
  description,
  digest,
  onRetry,
  homeHref = "/dashboard",
  homeLabel = "Back to Overview",
}: {
  title: string;
  description: string;
  digest?: string;
  /** Next's `reset()`. Omitted on `not-found`, where retrying is pointless. */
  onRetry?: () => void;
  homeHref?: string;
  homeLabel?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-5 px-4 py-16 text-center md:py-24">
      <div
        aria-hidden="true"
        className="flex h-12 w-12 items-center justify-center border-[1.5px] border-accent bg-accent/8 text-[22px] font-bold text-accent"
      >
        !
      </div>

      <div className="flex max-w-sm flex-col gap-2">
        <h1 className="font-display text-[19px] leading-tight text-ink">{title}</h1>
        <p className="text-[13.5px] leading-relaxed text-mute">{description}</p>
      </div>

      <div className="flex w-full max-w-[260px] flex-col gap-2">
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="press-scale flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi"
          >
            Try again
          </button>
        ) : null}
        <Link
          href={homeHref}
          className="press-scale flex items-center justify-center border-[1.5px] border-line bg-paper py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:border-ink"
        >
          {homeLabel}
        </Link>
      </div>

      {digest ? (
        <p className="text-[11px] text-mute3">
          Reference <span className="select-all font-mono">{digest}</span>
        </p>
      ) : null}
    </div>
  );
}
