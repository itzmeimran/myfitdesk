"use client";

import { CancelIcon, NextIcon, type IconType } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/** The design's bottom-sheet primitive: a dark backdrop + a panel sliding up
 * from the screen bottom, with an eyebrow/title header and a close button.
 * Every modal-style flow in the app (Create plan, Renew, Remind, Receipt,
 * Record payment, Add member, Switch branch) is built on this. */
export function Sheet({
  open,
  onClose,
  eyebrow,
  title,
  children,
  maxHeightClassName = "max-h-[88%]",
}: {
  open: boolean;
  onClose: () => void;
  eyebrow: string;
  title: string;
  children: React.ReactNode;
  maxHeightClassName?: string;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end">
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onClose}
        className="fade-in flex-1 cursor-pointer border-none bg-black/45"
      />
      <div
        className={`sheet-slide-up flex flex-col gap-3.5 overflow-y-auto border-t-[1.5px] border-ink bg-paper p-4 md:mx-auto md:w-full md:max-w-lg md:border-x-[1.5px] ${maxHeightClassName}`}
      >
        <div className="flex items-start justify-between gap-3">
          <span className="flex flex-col gap-1">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute">
              {eyebrow}
            </span>
            <span className="font-display text-[19px] tracking-[-0.025em]">{title}</span>
          </span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="-mr-2 -mt-2 flex h-10 w-10 flex-shrink-0 items-center justify-center text-mute"
          >
            <CancelIcon size={18} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** A tappable option row inside a sheet — matches the design's `sheet.rows`
 * pattern (label + hint on the left, a chevron/checkmark on the right).
 *
 * `icon` puts a semantic leading icon in front of the label, same
 * icon-before-text rule the app's buttons follow; `showChevron` draws the
 * trailing "goes somewhere" arrow as an icon rather than a typed "→". */
export function SheetRow({
  label,
  hint,
  icon: Icon,
  showChevron,
  right,
  active,
  onClick,
}: {
  label: string;
  hint?: string;
  icon?: IconType;
  showChevron?: boolean;
  right?: React.ReactNode;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-[52px] items-center gap-3 border-[1.5px] px-3.5 py-2.5 text-left ${
        active ? "border-ink bg-ink text-paper" : "border-line bg-transparent text-ink"
      }`}
    >
      {Icon ? <Icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden /> : null}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] font-bold">{label}</span>
        {hint ? (
          <span className={`text-[10.5px] ${active ? "text-mute3" : "text-mute"}`}>{hint}</span>
        ) : null}
      </span>
      {right ? <span className="text-xs">{right}</span> : null}
      {showChevron ? (
        <NextIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
      ) : null}
    </button>
  );
}
