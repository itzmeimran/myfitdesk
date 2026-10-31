import type { CSSProperties } from "react";
import Link from "next/link";
import { AnimatedNumber } from "@/components/AnimatedNumber";
import { LiveDot } from "@/components/LiveDot";
import { TONE, type DashTone } from "./tones";

/**
 * One Overview headline figure: a coloured top bar that grows in, a counting
 * number, a quiet line under it, and a lift on hover. `live` adds a pulsing
 * dot for a count that wants attention (memberships about to lapse).
 *
 * `step` is the tile's position in its row; it only sets the stagger.
 */
export function StatTile({
  label,
  value,
  sub,
  href,
  tone,
  live = false,
  muted = false,
  step = 0,
}: {
  label: string;
  value: number;
  sub?: string;
  href: string;
  tone: DashTone;
  live?: boolean;
  /** Draws the figure in grey instead of its tone — a zero that is not news. */
  muted?: boolean;
  step?: number;
}) {
  const t = TONE[tone];
  return (
    <Link
      href={href}
      style={{ "--d": `${0.08 + step * 0.07}s` } as CSSProperties}
      className={`db-in relative flex min-w-0 flex-col gap-2 overflow-hidden border p-4 pt-5 transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_6px_18px_rgba(27,21,18,0.08)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink md:px-[22px] md:pb-[22px] ${t.border} ${t.bg} ${t.hoverBorder}`}
    >
      <span
        aria-hidden
        style={{ "--d": `${0.3 + step * 0.08}s` } as CSSProperties}
        className={`db-grow absolute inset-x-0 top-0 h-[3px] ${t.bar}`}
      />
      <span className="flex items-center gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">{label}</span>
        {live ? (
          <span className="ml-auto">
            <LiveDot className={t.dot} />
          </span>
        ) : null}
      </span>
      <span
        className={`font-display text-[30px] leading-[1.05] tracking-[-0.02em] md:text-4xl ${
          muted ? "text-mute3" : tone === "ok" ? "text-ink" : t.text
        }`}
      >
        <AnimatedNumber value={value} />
      </span>
      {sub ? <span className="text-xs text-mute">{sub}</span> : null}
    </Link>
  );
}
