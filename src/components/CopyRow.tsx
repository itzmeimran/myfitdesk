"use client";

import { useState } from "react";
import { CopyIcon, ConfirmIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/** A labeled value with a copy-to-clipboard button — used wherever a
 * one-time credential (a generated username/password) needs to be shown
 * and copied, since it won't be shown again. */
export function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex items-center justify-between gap-2.5 border-[1.5px] border-ink bg-paper px-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.13em] text-mute">{label}</span>
        <span className="truncate font-mono text-[13px] font-bold">{value}</span>
      </div>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            // Clipboard access can be blocked (e.g. non-secure context) —
            // the value is still visible on screen to copy by hand.
          }
        }}
        className="flex flex-shrink-0 items-center justify-center gap-2 border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] transition hover:border-accent hover:text-accent active:scale-[0.97]"
      >
        {copied ? (
          <ConfirmIcon size={ICON_SIZE.button} aria-hidden />
        ) : (
          <CopyIcon size={ICON_SIZE.button} aria-hidden />
        )}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
