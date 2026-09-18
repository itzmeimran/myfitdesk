"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { PlanGroupRow } from "@/features/plans/queries";
import { deletePlanGroup } from "@/features/plans/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { useToast } from "@/components/Toast";
import { CancelIcon, DeleteIcon } from "@/core/ui/icons";

export type GroupFilter = "all" | string;

/**
 * Group filter chips above the Plans list — lets an owner (or anyone
 * viewing) narrow the screen down to one group's plans instead of scrolling
 * every section, and doubles as the fix for the "New group" button reading
 * as broken: a freshly created group has zero plans, so it never got a
 * section of its own before this — now it always gets a chip the instant
 * it's created (see `CreateGroupSheet`'s `onCreated`).
 *
 * Each non-default chip carries its own delete (×) — a real, permanent
 * delete, unlike "Archive" — gated server-side on the group having no plans
 * or membership history against it (see `deletePlanGroup`'s own comment).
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
  const router = useRouter();
  const toast = useToast();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const confirmingGroup = groups.find((g) => g.id === confirmingId) ?? null;

  function onDelete(groupId: string) {
    setError(null);
    startTransition(async () => {
      const result = await deletePlanGroup(groupId);
      if (result.error) {
        setError(result.error);
        return;
      }
      setConfirmingId(null);
      if (selected === groupId) onSelect("all");
      toast.success("Group deleted.");
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2.5">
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
                className={`flex items-center gap-1 px-3 active:scale-[0.97] ${
                  isSelected ? "" : "hover:text-ink"
                }`}
              >
                {g.name}
                {g.status === "archived" ? (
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
                <button
                  type="button"
                  aria-label={`Delete ${g.name}`}
                  onClick={() => {
                    setError(null);
                    setConfirmingId(g.id);
                  }}
                  className={`flex items-center border-l-[1.5px] px-2 transition active:scale-[0.9] ${
                    isSelected
                      ? "border-paper/30 hover:bg-accent"
                      : "border-line hover:border-accent hover:bg-accent hover:text-paper"
                  }`}
                >
                  <CancelIcon size={11} aria-hidden />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {confirmingGroup ? (
        <div
          role="alertdialog"
          aria-label={`Delete ${confirmingGroup.name}`}
          className="flex flex-col gap-2.5 border-[1.5px] border-accent bg-accent/8 p-3"
        >
          <span className="text-[13px] font-bold">Delete {confirmingGroup.name}?</span>
          <p className="text-[11.5px] text-mute">
            This can&apos;t be undone. A group that still has plans or membership records on it
            can&apos;t be deleted — archive it instead.
          </p>
          {error ? <p className="text-[11.5px] font-medium text-accent">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onDelete(confirmingGroup.id)}
              disabled={pending}
              className="flex items-center gap-1.5 bg-accent px-3 py-2 text-[10.5px] font-bold uppercase tracking-[0.08em] text-paper transition hover:bg-ink active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={DeleteIcon} pending={pending}>
                {pending ? "Deleting…" : "Delete group"}
              </ButtonLabel>
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmingId(null);
                setError(null);
              }}
              disabled={pending}
              className="border-[1.5px] border-line px-3 py-2 text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-ink hover:text-ink disabled:opacity-60"
            >
              Keep it
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
