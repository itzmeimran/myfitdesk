"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreIcon, type IconType } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export type ActionMenuItem = {
  key: string;
  label: string;
  icon?: IconType;
  onSelect: () => void;
  /** Rendered in the accent colour — for the destructive item. */
  danger?: boolean;
  disabled?: boolean;
};

const MENU_WIDTH = 184;

/**
 * A "⋯" overflow menu: a trigger button and a small list of actions in a
 * portalled, fixed-position popover (so a scrolling list or a Sheet can't clip
 * it). Same placement logic as the plan and member row menus — it flips above
 * the trigger near the bottom of the screen — but generic, so a new list
 * doesn't need a fourth hand-copied version.
 *
 * Keyboard: Enter/Space opens and focuses the first item, arrows move,
 * Home/End jump, Escape closes and returns focus to the trigger.
 */
export function ActionMenu({
  label,
  items,
  disabled = false,
}: {
  /** Accessible name, e.g. "More actions for Morning Batch". */
  label: string;
  items: readonly ActionMenuItem[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const placed = position !== null;

  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const el = triggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const gap = 4;
      const margin = 8;
      const below = window.innerHeight - rect.bottom - gap - margin >= items.length * 40 + 12;
      setPosition({
        left: Math.min(Math.max(margin, rect.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - margin),
        ...(below ? { top: rect.bottom + gap } : { bottom: window.innerHeight - rect.top + gap }),
      });
    }
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, items.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Move focus into the menu once it has first been placed.
  useEffect(() => {
    if (open && placed) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [open, placed]);

  function close(returnFocus: boolean) {
    setOpen(false);
    setPosition(null);
    if (returnFocus) triggerRef.current?.focus();
  }

  function onMenuKeyDown(e: React.KeyboardEvent) {
    const enabled = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    if (enabled.length === 0) return;
    const index = enabled.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      enabled[(index + 1) % enabled.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      enabled[(index - 1 + enabled.length) % enabled.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      enabled[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      enabled[enabled.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    <div className="relative flex-shrink-0">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => (open ? close(false) : setOpen(true))}
        className="press-scale flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center border-[1.5px] border-line text-mute transition-colors hover:border-ink hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:pointer-events-none disabled:opacity-50"
      >
        <MoreIcon size={ICON_SIZE.button} aria-hidden />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={label}
              onKeyDown={onMenuKeyDown}
              style={{ position: "fixed", left: position.left, top: position.top, bottom: position.bottom, width: MENU_WIDTH }}
              className="fade-in z-[55] flex flex-col overflow-hidden border-[1.5px] border-ink bg-paper py-1 shadow-[0_10px_28px_-12px_rgba(27,21,18,0.45)]"
            >
              {items.map(({ key, label: itemLabel, icon: Icon, onSelect, danger, disabled: itemDisabled }) => (
                <button
                  key={key}
                  type="button"
                  role="menuitem"
                  disabled={itemDisabled}
                  onClick={() => {
                    close(false);
                    onSelect();
                  }}
                  className={`flex min-h-[40px] w-full items-center gap-2.5 px-3 text-left text-[12.5px] font-semibold outline-none transition-colors hover:bg-sand focus-visible:bg-sand disabled:pointer-events-none disabled:opacity-50 ${
                    danger ? "text-accent" : "text-ink"
                  }`}
                >
                  {Icon ? <Icon size={ICON_SIZE.button} aria-hidden /> : null}
                  {itemLabel}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
