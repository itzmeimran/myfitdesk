"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CancelIcon, NextIcon, type IconType } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/** Open sheets, oldest first. Escape closes only the last one, so a
 * confirmation stacked on top of a form dismisses itself rather than also
 * throwing away the form underneath. */
const openSheetStack: object[] = [];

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
  variant = "sheet",
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  eyebrow: string;
  title: string;
  children: React.ReactNode;
  maxHeightClassName?: string;
  /** `sheet` is the padded bottom sheet every flow uses. `dialog` is for a
   * form that owns its own scrolling body and sticky footer: on a phone it is
   * still a bottom sheet, from `md` up it is a centred modal, and the panel
   * stops scrolling so the footer stays put while the body scrolls. */
  variant?: "sheet" | "dialog";
  wide?: boolean;
}) {
  const dialog = variant === "dialog";
  const panelRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Locks the page underneath so it can't be scrolled behind the sheet — the
  // sheet's own panel stays scrollable via its `overflow-y-auto` below.
  useEffect(() => {
    if (!open) return;
    const token = {};
    openSheetStack.push(token);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && openSheetStack[openSheetStack.length - 1] === token) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      const at = openSheetStack.indexOf(token);
      if (at !== -1) openSheetStack.splice(at, 1);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  // Focus management for the dialog: move focus inside when it opens (unless
  // a child already took it with `autoFocus`), keep Tab/Shift+Tab cycling
  // within the panel instead of walking out onto the dimmed page, and hand
  // focus back to whatever opened the sheet when it closes.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();

    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !panel) return;
      const focusable = [
        ...panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trapTab);
    return () => {
      document.removeEventListener("keydown", trapTab);
      if (opener?.isConnected) opener.focus();
    };
  }, [open, mounted]);

  // Rendered into <body>, not in place: any ancestor with a transform, filter
  // or running animation (Overview's `.db-in` fade-in) becomes the containing
  // block for `position: fixed`, which squashed and clipped the sheet to that
  // ancestor's box instead of the viewport.
  if (!open || !mounted) return null;

  return createPortal(
    <div className={`fixed inset-0 z-40 flex flex-col justify-end ${dialog ? "md:justify-center md:p-6" : ""}`}>
      {/* The dimmer is positioned, not a flex sibling. As `flex-1` it only
          filled the space ABOVE the panel, so everything beside and below the
          panel stayed at full brightness — measured at 1280x900: the backdrop
          covered 1280x472 while 428px below it and 384px of gutter on each
          side of the centred panel were left undimmed. On a phone, where the
          panel is full-width, only the strip below it showed; on desktop it
          was most of the lower half of the screen, which read as the dimming
          being applied to the wrong thing.
          `absolute inset-0` covers the whole viewport; the panel takes
          `relative` so it still paints above it. */}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onClose}
        className="fade-in absolute inset-0 cursor-pointer border-none bg-black/45"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`sheet-slide-up relative flex flex-col border-t-[1.5px] border-ink bg-paper text-ink outline-none md:mx-auto md:w-full ${
          dialog
            ? `overflow-hidden md:border-[1.5px] ${wide ? "md:max-w-[1120px]" : "md:max-w-[580px]"}`
            : "gap-3.5 overflow-y-auto p-4 md:max-w-lg md:border-x-[1.5px]"
        } ${maxHeightClassName}`}
      >
        <div
          className={`flex justify-between gap-3 ${
            dialog ? "flex-shrink-0 items-center border-b border-line px-5 py-4 md:px-6 md:py-5" : "items-start"
          }`}
        >
          <span className="flex flex-col gap-1">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute">
              {eyebrow}
            </span>
            <span className={`font-display tracking-[-0.025em] ${dialog ? "text-[22px]" : "text-[19px]"}`}>{title}</span>
          </span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className={`flex h-10 w-10 flex-shrink-0 items-center justify-center text-mute transition-colors hover:text-ink ${
              dialog ? "-mr-2" : "-mr-2 -mt-2"
            }`}
          >
            <CancelIcon size={18} aria-hidden />
          </button>
        </div>
        {dialog ? <div className="flex min-h-0 flex-1 flex-col">{children}</div> : children}
      </div>
    </div>,
    document.body,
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
