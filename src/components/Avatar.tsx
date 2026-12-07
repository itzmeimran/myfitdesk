"use client";

import { useEffect, useState } from "react";
import { CancelIcon } from "@/core/ui/icons";

/** Circular avatar used everywhere a member is shown — falls back to
 * initials on the same bg-sand/bg-ink treatment already used for the
 * initials-only badges this replaces, so a member with no photo looks
 * exactly like it always did.
 *
 * When there's a real photo, clicking it opens a full-screen preview with a
 * close (×) button — same backdrop/close treatment as `Sheet`. A "use
 * client" component (not just a plain `<img>`) specifically so this works
 * from every call site, including rows that are themselves a `<Link>` (the
 * Members list): the click handler stops propagation so opening the
 * lightbox never also triggers the row's own navigation. */
export function Avatar({
  url,
  name,
  fallbackUrl,
  size = 36,
  dark = false,
  preview = true,
  squareFallback = false,
}: {
  url: string | null;
  fallbackUrl?: string;
  name: string;
  size?: number;
  dark?: boolean;
  /** Disable the photo lightbox when the avatar should follow its parent link. */
  preview?: boolean;
  /** Draw the initials badge square, so a member with a photo (round) and one
   * without (square) are told apart at a glance. Photos stay round either way. */
  squareFallback?: boolean;
}) {
  const [open, setOpen] = useState(false);

  // Locks background scroll while the full-screen preview is open — same
  // reasoning as `Sheet`'s own lock.
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const initials =
    name
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";

  const style = { width: size, height: size, fontSize: Math.max(10, size * 0.32) };

  const recoverPhoto = fallbackUrl ? (event: React.SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    if (img.getAttribute("src") !== fallbackUrl) img.src = fallbackUrl;
  } : undefined;

  if (url) {
    if (!preview) {
      return (
        <img
          src={url}
          onError={recoverPhoto}
          alt={name}
          style={style}
          className="flex-shrink-0 rounded-full border-[1.5px] border-ink object-cover"
        />
      );
    }

    return (
      <>
        <span
          role="button"
          tabIndex={0}
          aria-label={`View ${name}'s photo`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
          className="flex-shrink-0 cursor-pointer"
        >
          <img
            src={url}
          onError={recoverPhoto}
            alt={name}
            style={style}
            className="flex-shrink-0 rounded-full border-[1.5px] border-ink object-cover"
          />
        </span>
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
            <img
              src={url}
          onError={recoverPhoto}
              alt={name}
              className="scale-in max-h-[85vh] max-w-[90vw] rounded-lg object-contain"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        ) : null}
      </>
    );
  }

  return (
    <span
      style={style}
      className={`flex flex-shrink-0 items-center justify-center font-bold ${
        squareFallback ? "" : "rounded-full"
      } ${dark ? "bg-ink text-hi" : "bg-sand text-ink"}`}
    >
      {initials}
    </span>
  );
}
