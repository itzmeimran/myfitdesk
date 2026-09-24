"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useFormStatus } from "react-dom";
import { freezeSubscription, unfreezeSubscription } from "@/features/subscriptions/actions";
import { MoreIcon, ShowIcon, EditIcon, RenewIcon, ArchiveIcon, RestoreIcon, WhatsAppIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const ITEM_CLASS =
  "flex min-h-[38px] w-full items-center gap-2.5 px-3 text-left text-[12.5px] font-semibold text-ink transition-colors hover:bg-sand disabled:pointer-events-none disabled:opacity-60";

/**
 * The per-row "⋯" menu — one compact trigger instead of several always-
 * visible action buttons on every row (View/Edit/Renew live on the member's
 * own detail page, which this just navigates to; Freeze/Unfreeze reuses the
 * exact same `freezeSubscription`/`unfreezeSubscription` form actions the
 * detail page's own toggle already calls; WhatsApp is the same `wa.me` deep
 * link pattern used everywhere else in this app).
 *
 * Portalled to `<body>` with fixed positioning (mirrors `Select`'s own
 * dropdown) rather than a plain `absolute` popover, because a list row can
 * sit anywhere down a long, scrollable page — an absolutely-positioned menu
 * would get clipped by the viewport near the bottom of the list.
 */
export function MemberRowMenu({
  memberId,
  name,
  phone,
  branchSuffix,
  canManage,
  subscriptionId,
  subscriptionStatus,
}: {
  memberId: string;
  name: string;
  phone: string | null;
  branchSuffix: string;
  canManage: boolean;
  subscriptionId: string | null;
  subscriptionStatus: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const MENU_WIDTH = 208;

  function place() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
    const below = spaceBelow >= 190;
    setPosition({
      left: Math.min(Math.max(margin, rect.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - margin),
      ...(below ? { top: rect.bottom + gap } : { bottom: window.innerHeight - rect.top + gap }),
    });
  }

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const detailHref = `/dashboard/members/${memberId}${branchSuffix}`;
  const canFreeze = canManage && Boolean(subscriptionId) && (subscriptionStatus === "active" || subscriptionStatus === "frozen");

  return (
    <div className="relative flex-shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${name}`}
        onClick={(e) => {
          // The row's own content is a sibling <Link>, not an ancestor, so
          // this doesn't need stopPropagation to avoid a nested-anchor bug —
          // but a bare toggle is still the right behavior here regardless.
          e.preventDefault();
          setOpen((o) => !o);
        }}
        className="press-scale flex h-9 w-9 flex-shrink-0 items-center justify-center text-mute transition-colors hover:text-ink"
      >
        <MoreIcon size={ICON_SIZE.button} aria-hidden />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Actions for ${name}`}
              style={{
                position: "fixed",
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                width: MENU_WIDTH,
              }}
              className="fade-in z-[55] flex flex-col overflow-hidden border-[1.5px] border-ink bg-paper py-1 shadow-[0_10px_28px_-12px_rgba(27,21,18,0.45)]"
            >
              <Link role="menuitem" href={detailHref} onClick={() => setOpen(false)} className={ITEM_CLASS}>
                <ShowIcon size={ICON_SIZE.button} aria-hidden />
                View member
              </Link>

              {canManage ? (
                <Link
                  role="menuitem"
                  href={`${detailHref}&edit=1`}
                  onClick={() => setOpen(false)}
                  className={ITEM_CLASS}
                >
                  <EditIcon size={ICON_SIZE.button} aria-hidden />
                  Edit
                </Link>
              ) : null}

              {canManage ? (
                <Link role="menuitem" href={detailHref} onClick={() => setOpen(false)} className={ITEM_CLASS}>
                  <RenewIcon size={ICON_SIZE.button} aria-hidden />
                  Renew membership
                </Link>
              ) : null}

              {canFreeze ? (
                <form action={subscriptionStatus === "frozen" ? unfreezeSubscription : freezeSubscription} role="none">
                  <input type="hidden" name="subscriptionId" value={subscriptionId ?? ""} />
                  <FreezeMenuItem frozen={subscriptionStatus === "frozen"} />
                </form>
              ) : null}

              {phone ? (
                <a
                  role="menuitem"
                  href={`https://wa.me/${phone.replace("+", "")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setOpen(false)}
                  className={ITEM_CLASS}
                >
                  <WhatsAppIcon size={ICON_SIZE.button} aria-hidden />
                  WhatsApp
                </a>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

/** Left-aligned to match the other menu rows — `SubmitButton` centers its
 * content, which reads fine for a full-width form button but not inside a
 * left-aligned icon+label menu list, so this reads `useFormStatus` directly
 * instead. Doesn't close the menu itself on click: the submit is a real
 * form action (freezeSubscription/unfreezeSubscription, which already
 * revalidates "/dashboard/members"), and unmounting the portal mid-submit
 * is worth avoiding even though React batches the state update — the menu
 * closes on its own via the existing click-outside/Escape handlers once the
 * row's data (and this button's own label) has updated. */
function FreezeMenuItem({ frozen }: { frozen: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={ITEM_CLASS}>
      {frozen ? <RestoreIcon size={ICON_SIZE.button} aria-hidden /> : <ArchiveIcon size={ICON_SIZE.button} aria-hidden />}
      {pending ? (frozen ? "Unfreezing…" : "Freezing…") : frozen ? "Unfreeze membership" : "Freeze membership"}
    </button>
  );
}
