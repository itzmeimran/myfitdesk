"use client";

import { useState } from "react";
import Link from "next/link";
import { formatMinor } from "@/core/money/format";
import { ShowIcon, HideIcon } from "@/core/ui/icons";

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
  duesHref,
}: {
  collectedMinor: number;
  currency: string;
  collectedShare: number;
  pendingMinor: number;
  pendingCount: number;
  /** P3.3: "Chase dues" opens the Payments screen already filtered to
   * `pending_confirmation` rows (`?dues=1`), not the full transaction
   * history — see the Payments page's `duesOnly` handling. */
  duesHref: string;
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
          {hidden ? <HideIcon size={16} aria-hidden /> : <ShowIcon size={16} aria-hidden />}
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
        <Link href={duesHref} className="text-[11px] font-bold text-hi">
          Chase dues →
        </Link>
      </div>
    </div>
  );
}


