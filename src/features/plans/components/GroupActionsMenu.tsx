"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, useFormStatus } from "react-dom";
import { archivePlanGroup, unarchivePlanGroup } from "@/features/plans/actions";
import { MoreIcon, EditIcon, ArchiveIcon, UnarchiveIcon, CalendarIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EditGroupSheet } from "./EditGroupSheet";
import { GroupAccessScheduleSheet } from "./GroupAccessScheduleSheet";
import type { PlanGroupAccessWindowRow, PlanGroupRow } from "../queries";

const ITEM_CLASS =
  "flex min-h-[38px] w-full items-center gap-2.5 px-3 text-left text-[12.5px] font-semibold text-ink transition-colors hover:bg-sand disabled:pointer-events-none disabled:opacity-50";

/**
 * The group header's "⋯" menu — replaces the old always-visible "EDIT
 * GROUP" text link, which sat disconnected on the far right of the header.
 * Same portalled-dropdown pattern `MemberRowMenu`/`MemberDetailMenu`
 * already use, reused here rather than reinvented.
 *
 * A group is never hard-deleted (see `actions.ts`'s own comment: every plan
 * and membership that could reference one carries `on delete restrict`), so
 * this only ever offers Edit and Archive/Unarchive — the same two actions
 * that already existed, just no longer split across a text link and a
 * separate chip toggle.
 */
export function GroupActionsMenu({
  group,
  accessWindows,
}: {
  group: PlanGroupRow;
  accessWindows: PlanGroupAccessWindowRow[];
}) {
  const [open, setOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const MENU_WIDTH = 200;

  function place() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
    const below = spaceBelow >= 140;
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

  const isArchived = group.status === "archived";

  return (
    <div className="relative flex-shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More actions for ${group.name}`}
        onClick={() => setOpen((o) => !o)}
        className="press-scale flex h-8 w-8 flex-shrink-0 items-center justify-center text-mute transition-colors hover:text-ink"
      >
        <MoreIcon size={ICON_SIZE.button} aria-hidden />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`More actions for ${group.name}`}
              style={{
                position: "fixed",
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                width: MENU_WIDTH,
              }}
              className="fade-in z-[55] flex flex-col overflow-hidden border-[1.5px] border-ink bg-paper py-1 shadow-[0_10px_28px_-12px_rgba(27,21,18,0.45)]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setEditOpen(true);
                  setOpen(false);
                }}
                className={ITEM_CLASS}
              >
                <EditIcon size={ICON_SIZE.button} aria-hidden />
                Edit group
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setScheduleOpen(true);
                  setOpen(false);
                }}
                className={ITEM_CLASS}
              >
                <CalendarIcon size={ICON_SIZE.button} aria-hidden />
                Access schedule
              </button>

              {group.is_default ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled
                  title="The default group can't be archived."
                  className={ITEM_CLASS}
                >
                  <ArchiveIcon size={ICON_SIZE.button} aria-hidden />
                  Archive group
                </button>
              ) : (
                <form
                  action={isArchived ? unarchivePlanGroup : archivePlanGroup}
                  role="none"
                  onSubmit={() => setOpen(false)}
                >
                  <input type="hidden" name="groupId" value={group.id} />
                  <GroupMenuSubmit archived={isArchived} />
                </form>
              )}
            </div>,
            document.body,
          )
        : null}

      <EditGroupSheet groupId={group.id} name={group.name} hideTrigger open={editOpen} onOpenChange={setEditOpen} />
      {scheduleOpen ? (
        <GroupAccessScheduleSheet
          group={group}
          windows={accessWindows}
          open
          onOpenChange={setScheduleOpen}
        />
      ) : null}
    </div>
  );
}

function GroupMenuSubmit({ archived }: { archived: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} role="menuitem" className={ITEM_CLASS}>
      {archived ? <UnarchiveIcon size={ICON_SIZE.button} aria-hidden /> : <ArchiveIcon size={ICON_SIZE.button} aria-hidden />}
      {pending ? (archived ? "Unarchiving…" : "Archiving…") : archived ? "Unarchive group" : "Archive group"}
    </button>
  );
}
