"use client";

import { useFormStatus } from "react-dom";
import type { IconType } from "@/core/ui/icons";
import type { PlanGroupRow } from "@/features/plans/queries";
import { archivePlanGroup, unarchivePlanGroup } from "@/features/plans/actions";
import { ArchiveIcon, UnarchiveIcon, SpinnerIcon } from "@/core/ui/icons";

export type GroupFilter = "all" | string;

/**
 * Group filter chips above the Plans list — lets an owner (or anyone
 * viewing) narrow the screen down to one group's plans instead of scrolling
 * every section, and doubles as the fix for the "New group" button reading
 * as broken: a freshly created group has zero plans, so it never got a
 * section of its own before this — now it always gets a chip the instant
 * it's created (see `CreateGroupSheet`'s `onCreated`).
 *
 * Each non-default chip carries a one-tap archive/unarchive toggle —
 * **not** a delete. A group is never hard-deleted (see `actions.ts`'s own
 * comment: `on delete restrict` on every plan/subscription that could
 * reference one), so offering "delete" here only ever led to a dead end for
 * any group actually in use. Archiving is the real, already-built way to
 * retire a group — it stops new plans/sales from being filed under it while
 * leaving every existing plan and membership record untouched — and, like
 * every other archive/unarchive action in this app, needs no confirmation
 * step since it's fully reversible from the same toggle.
 */
export function GroupChips({
  groups,
  selected,
  onSelect,
  isOwner,
}: {
  groups: PlanGroupRow[];
  selected: GroupFilter;
  onSelect: (value: GroupFilter) => void;
  isOwner: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter plans by group">
      <button
        type="button"
        onClick={() => onSelect("all")}
        aria-pressed={selected === "all"}
        className={`flex min-h-[34px] items-center border-[1.5px] px-3 text-[11px] font-bold transition active:scale-[0.97] ${
          selected === "all"
            ? "border-ink bg-ink text-paper"
            : "border-line text-mute hover:border-ink hover:text-ink"
        }`}
      >
        All groups
      </button>
      {groups.map((g) => {
        const isSelected = selected === g.id;
        const isArchived = g.status === "archived";
        return (
          <div
            key={g.id}
            className={`flex min-h-[34px] items-stretch border-[1.5px] text-[11px] font-bold transition ${
              isSelected ? "border-ink bg-ink text-paper" : "border-line text-mute"
            }`}
          >
            <button
              type="button"
              onClick={() => onSelect(g.id)}
              aria-pressed={isSelected}
              className={`flex items-center gap-1 px-3 active:scale-[0.97] ${isSelected ? "" : "hover:text-ink"}`}
            >
              {g.name}
              {isArchived ? (
                <span
                  className={`text-[9px] font-bold uppercase tracking-[0.08em] ${
                    isSelected ? "text-paper/70" : "text-mute2"
                  }`}
                >
                  archived
                </span>
              ) : null}
            </button>
            {isOwner && !g.is_default ? (
              <form action={isArchived ? unarchivePlanGroup : archivePlanGroup}>
                <input type="hidden" name="groupId" value={g.id} />
                <GroupArchiveToggle
                  name={g.name}
                  actionLabel={isArchived ? "Unarchive" : "Archive"}
                  icon={isArchived ? UnarchiveIcon : ArchiveIcon}
                  isSelected={isSelected}
                />
              </form>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function GroupArchiveToggle({
  name,
  actionLabel,
  icon: Icon,
  isSelected,
}: {
  name: string;
  actionLabel: "Archive" | "Unarchive";
  icon: IconType;
  isSelected: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-label={`${actionLabel} ${name}`}
      className={`flex items-center border-l-[1.5px] px-2 transition active:scale-[0.9] disabled:pointer-events-none disabled:opacity-60 ${
        isSelected
          ? "border-paper/30 hover:bg-paper/15"
          : "border-line hover:border-ink hover:bg-ink hover:text-paper"
      }`}
    >
      {pending ? <SpinnerIcon size={11} className="animate-spin" aria-hidden /> : <Icon size={11} aria-hidden />}
    </button>
  );
}
