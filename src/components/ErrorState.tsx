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

import { Button } from "@/components/Button";
import { OverviewIcon, RefreshIcon, type IconType } from "@/core/ui/icons";

export function ErrorState({
  title,
  description,
  digest,
  onRetry,
  homeHref = "/dashboard",
  homeLabel = "Back to Overview",
  homeIcon = OverviewIcon,
}: {
  title: string;
  description: string;
  digest?: string;
  /** Next's `reset()`. Omitted on `not-found`, where retrying is pointless. */
  onRetry?: () => void;
  homeHref?: string;
  homeLabel?: string;
  /** The icon that matches `homeLabel`. */
  homeIcon?: IconType;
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
          <Button variant="primary" icon={RefreshIcon} onClick={onRetry}>
            Try again
          </Button>
        ) : null}
        <Button variant="secondary" icon={homeIcon} href={homeHref}>
          {homeLabel}
        </Button>
      </div>

      {digest ? (
        <p className="text-[11px] text-mute3">
          Reference <span className="select-all font-mono">{digest}</span>
        </p>
      ) : null}
    </div>
  );
}
