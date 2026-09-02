"use client";

import { useState } from "react";
import Link from "next/link";
import { formatMinor } from "@/core/money/format";

const MASK = "••••••";

/** The Overview "Collected this month" card, with an eye toggle (top-right,
 * same row as the label) to hide the amounts from anyone glancing at the
 * screen. State is local/unpersisted — it resets to visible on reload. */
export function CollectedCard({
  collectedMinor,
  currency,
  collectedShare,
  pendingMinor,
  pendingCount,
  paymentsHref,
}: {
  collectedMinor: number;
  currency: string;
  collectedShare: number;
  pendingMinor: number;
  pendingCount: number;
  paymentsHref: string;
}) {
  const [hidden, setHidden] = useState(false);

  const pendingText =
    pendingMinor > 0
      ? `${hidden ? MASK : formatMinor(pendingMinor, currency)} pending · ${pendingCount} payment${pendingCount === 1 ? "" : "s"}`
      : "Nothing pending confirmation";

  return (
    <div className="flex flex-col gap-2.5 bg-ink p-4 text-paper">
      <div className="flex items-center justify-between gap-2.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-hi">
          Collected this month
        </span>
        <button
          type="button"
          onClick={() => setHidden((h) => !h)}
          aria-label={hidden ? "Show amounts" : "Hide amounts"}
          aria-pressed={hidden}
          className="-mr-1 -mt-1 flex h-7 w-7 flex-shrink-0 items-center justify-center text-mute3 hover:text-hi"
        >
          {hidden ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
      <span className="font-display text-[29px] tracking-[-0.02em]">
        {hidden ? MASK : formatMinor(collectedMinor, currency)}
      </span>
      <div className="flex h-1.5 bg-inkline">
        <span className="bg-hi" style={{ width: `${collectedShare}%` }} />
      </div>
      <div className="flex items-center justify-between gap-2.5">
        <span className="text-[10.5px] text-mute3">{pendingText}</span>
        <Link href={paymentsHref} className="text-[11px] font-bold text-hi">
          Chase dues →
        </Link>
      </div>
    </div>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.4 10.4 0 0 1 12 19c-7 0-11-7-11-7a21.5 21.5 0 0 1 5.06-5.94M9.9 4.24A10.4 10.4 0 0 1 12 4c7 0 11 7 11 7a21.5 21.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}
