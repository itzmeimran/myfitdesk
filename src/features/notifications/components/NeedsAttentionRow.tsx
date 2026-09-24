"use client";

import Link from "next/link";
import type { ReactNode } from "react";

/**
 * A "Needs attention" card that stays clickable as a whole (navigates to
 * `href` on click, matching this section's original behavior) while still
 * hosting one genuinely interactive control — a Send Reminder button, say —
 * without the two capturing each other's clicks. A plain `<Link>` wrapping a
 * `<button>` is invalid HTML (nested interactive elements) and would fire
 * both the button's own handler and a navigation on every click; this keeps
 * the button as a sibling instead, stopping its own click from bubbling up
 * to the row's.
 */
export function NeedsAttentionRow({
  href,
  ariaLabel,
  action,
  children,
}: {
  href: string;
  ariaLabel: string;
  /** Rendered after `children`, outside the click-to-navigate target. Real
   * pointer events land on this directly (it paints above the full-card
   * link, and the two are siblings rather than nested), so it needs no
   * click-stopping of its own. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative flex w-full items-center gap-3.5 border-b border-line px-4 py-3.5 transition-colors last:border-b-0 hover:bg-sand/50 md:px-5">
      <Link href={href} className="absolute inset-0" aria-label={ariaLabel} />
      <div className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-3.5">
        {children}
      </div>
      {action ? <div className="relative flex-shrink-0">{action}</div> : null}
    </div>
  );
}
