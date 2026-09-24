"use client";

import { useEffect, useState } from "react";
import { CancelIcon } from "@/core/ui/icons";

/** Opens a member's ID card inline, full-screen — same backdrop/close
 * treatment as `Avatar`'s photo lightbox — instead of navigating to it via
 * `<a href target="_blank">`. That anchor put the raw storage URL (bucket,
 * key, and for R2 a presigned signature) in the browser's address bar; an
 * `<img>`/`<iframe>` embed uses the same URL as its `src` without ever
 * exposing it there. Locks background scroll while open, matching `Sheet`. */
export function IdCardViewer({
  url,
  isPdf,
  label,
  className,
  children,
  open: openProp,
  onOpenChange,
}: {
  url: string;
  isPdf: boolean;
  label?: string;
  className?: string;
  children?: React.ReactNode;
  /** Controlled mode — when provided (together with `onOpenChange`), this
   * component renders no trigger of its own and just the lightbox, so a
   * "View ID" item somewhere else (a menu, say) can open the exact same
   * viewer instead of a second copy of it. Omitted call sites keep working
   * exactly as before, driving their own internal open state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : internalOpen;
  const setOpen = (value: boolean) => {
    onOpenChange?.(value);
    if (!controlled) setInternalOpen(value);
  };

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return (
    <>
      {children ? (
        <button
          type="button"
          title={label ?? "View full size"}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
          className={className}
        >
          {children}
        </button>
      ) : null}
      {open ? (
        <div
          className="fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <button
            type="button"
            aria-label="Close"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }}
            className="absolute right-4 top-4 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border-[1.5px] border-paper/40 text-paper"
          >
            <CancelIcon size={20} aria-hidden />
          </button>
          {isPdf ? (
            <iframe
              src={url}
              title="Member ID card"
              className="scale-in h-[85vh] w-[92vw] max-w-3xl border-0 bg-paper"
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed/blob URL, not something next/image should cache
            <img
              src={url}
              alt="Member ID card"
              className="scale-in max-h-[85vh] max-w-[90vw] rounded-lg object-contain"
              onClick={(e) => e.stopPropagation()}
            />
          )}
        </div>
      ) : null}
    </>
  );
}
