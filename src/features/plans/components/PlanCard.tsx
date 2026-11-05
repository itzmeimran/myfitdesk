"use client";

import { Button } from "@/components/Button";
import { useState, useTransition } from "react";
import type { CSSProperties } from "react";
import type { PlanRow, PlanGroupRow } from "../queries";
import { PlanFormDialog } from "./PlanFormDialog";
import { ArchivePlanSheet } from "./ArchivePlanSheet";
import { ActionMenu, type ActionMenuItem } from "@/components/ActionMenu";
import { unarchivePlan } from "@/features/plans/actions";
import { durationLabel, perMonthLabel, planTotalMinor, termGhost } from "@/features/plans/pricing";
import { useCountUp, useSeen } from "@/core/ui/use-count-up";
import { formatMinorTrimmed } from "@/core/money/format";
import { ArchiveIcon, CalendarIcon, CopyIcon, EditIcon, MembersIcon, UnarchiveIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const ICON_BUTTON =
  "press-scale flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center text-mute transition-colors hover:bg-sand hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink disabled:pointer-events-none disabled:opacity-50";

/**
 * One plan: name and status, the price with what it works out to per month,
 * its length and how many members are on it, and — for an owner — a footer
 * strip of actions.
 *
 * The footer shows Edit plus Duplicate / Archive as icons from `sm` up; on a
 * phone only Edit and the ⋯ menu show, because four tappable targets in a
 * ~300px card is cramped. The ⋯ menu always carries all three, so nothing is
 * reachable only on a wide screen.
 *
 * Duplicate opens the create dialog pre-filled from this plan — it is a
 * shortcut to a new plan, not a copy of the row, so nothing is written until
 * the owner confirms it.
 */
export function PlanCard({
  plan,
  groups,
  members,
  isOwner,
  gstDefaultPercent,
  index = 0,
}: {
  plan: PlanRow;
  groups: PlanGroupRow[];
  members: number;
  isOwner: boolean;
  gstDefaultPercent: number | null;
  /** Position in its group's grid; only staggers the entrance. */
  index?: number;
}) {
  const archived = plan.status === "archived";
  const totalMinor = planTotalMinor(plan.list_price_minor, plan.gst_enabled, plan.gst_percent, gstDefaultPercent);
  const gstRate = plan.gst_enabled ? (plan.gst_percent ?? gstDefaultPercent) : null;
  const [editOpen, setEditOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [unarchiving, startUnarchive] = useTransition();
  const [cardRef, seen] = useSeen<HTMLDivElement>();
  // Capped so a long list wrapping onto several rows doesn't leave the last
  // cards waiting.
  const delayMs = Math.min(index, 5) * 90;
  const ghost = termGhost(plan.duration_days);
  // The price counts up in whole currency units and settles on the exact
  // figure (paise included), so what ends up on screen is never a rounded one.
  const majorUnits = Math.round(totalMinor / 100);
  const countedUnits = useCountUp(majorUnits, seen, delayMs) ?? majorUnits;
  const priceText =
    countedUnits === majorUnits
      ? formatMinorTrimmed(totalMinor, plan.currency)
      : formatMinorTrimmed(countedUnits * 100, plan.currency);
  const countedTerm = useCountUp(ghost.value, seen, delayMs) ?? ghost.value;

  const values = {
    name: plan.name,
    groupId: plan.group_id,
    durationDays: plan.duration_days,
    priceRupees: (plan.list_price_minor / 100).toFixed(2),
    gstEnabled: plan.gst_enabled,
    gstPercent: plan.gst_percent !== null ? String(plan.gst_percent) : "",
  };

  function unarchive() {
    startUnarchive(async () => {
      const fd = new FormData();
      fd.set("planId", plan.id);
      await unarchivePlan(fd);
    });
  }

  const menuItems: ActionMenuItem[] = [
    { key: "edit", label: "Edit plan", icon: EditIcon, onSelect: () => setEditOpen(true) },
    { key: "duplicate", label: "Duplicate plan", icon: CopyIcon, onSelect: () => setDuplicateOpen(true) },
    archived
      ? { key: "unarchive", label: "Unarchive", icon: UnarchiveIcon, onSelect: unarchive, disabled: unarchiving }
      : { key: "archive", label: "Archive plan", icon: ArchiveIcon, onSelect: () => setArchiveOpen(true), danger: true },
  ];

  return (
    // The wrapper carries the entrance (it ends on `transform: none`, which keeps
    // the dialogs below position:fixed-safe) and is the size container the
    // numeral scales from. The card inside is what lifts on hover.
    <div
      ref={cardRef}
      className="pc-card-in @container min-w-0"
      style={{ animationDelay: `${delayMs}ms`, animationPlayState: seen ? "running" : "paused" }}
    >
    <div
      className={`group relative flex h-full min-w-0 flex-col overflow-hidden border-[1.5px] border-[#d9cebf] bg-paper transition-[transform,box-shadow,border-color] duration-300 hover:border-ink hover:shadow-[0_14px_28px_-16px_rgba(27,21,18,0.45)] motion-safe:hover:-translate-y-1 ${archived ? "opacity-75" : ""}`}
    >
      {/* The dot grid spans the whole card, footer included, which is why the
          footer below is translucent rather than a solid strip. */}
      <span aria-hidden className="pc-dots absolute inset-y-0 right-0 z-0 w-[62%]" />
      <div className="relative z-10 flex flex-1 flex-col gap-1.5 p-5">
        {/* The outlined term numeral: bottom right of the card, just above the
            footer, under the text. Faint on purpose. */}
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-3 right-5 -z-10 transition-transform duration-[900ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] group-hover:-translate-x-1.5 group-hover:-translate-y-1"
        >
          <div className="pc-ghost-in flex flex-col items-end gap-1.5" style={{ animationDelay: `${delayMs}ms` }}>
            <span
              className="pc-ghost-num leading-[0.8] tracking-[-0.04em] group-hover:[--pc-ghost:rgba(191,59,21,0.45)]"
              style={{ "--pc-ghost-size": "clamp(3.5rem, 28cqw, 6rem)" } as CSSProperties}
            >
              {String(countedTerm).padStart(2, "0")}
            </span>
            <span className="text-[10px] font-bold tracking-[0.2em] text-accent/35">{ghost.unit}</span>
          </div>
        </div>

        <div className="flex items-start justify-between gap-2.5">
          <span className="min-w-0 break-words text-[16px] font-bold leading-snug line-clamp-2">{plan.name}</span>
          <span
            className={`flex flex-shrink-0 items-center gap-1.5 pt-0.5 text-[11px] font-bold uppercase tracking-[0.12em] ${
              archived ? "text-mute2" : "text-positive"
            }`}
          >
            <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${archived ? "bg-mute3" : "pc-pulse-dot bg-positive"}`} />
            {plan.status}
          </span>
        </div>

        <div className="mt-2.5 flex flex-col gap-1.5">
          <span
            className="pc-plan-price font-bold leading-none tracking-[-0.03em] tabular-nums"
            aria-label={formatMinorTrimmed(totalMinor, plan.currency)}
          >
            {priceText}
          </span>
          <span className="text-[13px] text-mute">
            {perMonthLabel(totalMinor, plan.duration_days, plan.currency)}
          </span>
          {gstRate !== null && gstRate > 0 ? (
            <span className="text-[13px] text-mute2">Includes {gstRate}% GST</span>
          ) : null}
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-mute">
          <span className="flex items-center gap-1.5">
            <CalendarIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute2" aria-hidden />
            {durationLabel(plan.duration_days)}
          </span>
          <span className="flex items-center gap-1.5">
            <MembersIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute2" aria-hidden />
            {members} member{members === 1 ? "" : "s"}
          </span>
        </div>
      </div>

      {isOwner ? (
        <>
          <div className="relative z-10 flex items-center justify-between gap-2 border-t border-[#e4dbcf] bg-ink/[0.025] px-4 py-2">
            <Button variant="text" size="sm" icon={EditIcon} onClick={() => setEditOpen(true)}>
              Edit
            </Button>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setDuplicateOpen(true)}
                aria-label={`Duplicate ${plan.name}`}
                title="Duplicate"
                className={`${ICON_BUTTON} hidden sm:flex`}
              >
                <CopyIcon size={ICON_SIZE.button} aria-hidden />
              </button>
              <button
                type="button"
                disabled={unarchiving}
                onClick={archived ? unarchive : () => setArchiveOpen(true)}
                aria-label={archived ? `Unarchive ${plan.name}` : `Archive ${plan.name}`}
                title={archived ? "Unarchive" : "Archive"}
                className={`${ICON_BUTTON} hidden sm:flex`}
              >
                {archived ? (
                  <UnarchiveIcon size={ICON_SIZE.button} aria-hidden />
                ) : (
                  <ArchiveIcon size={ICON_SIZE.button} aria-hidden />
                )}
              </button>
              <ActionMenu label={`More actions for ${plan.name}`} items={menuItems} />
            </div>
          </div>
        </>
      ) : null}
    </div>

      {isOwner ? (
        <>
          <PlanFormDialog
            open={editOpen}
            onClose={() => setEditOpen(false)}
            mode="edit"
            planId={plan.id}
            groups={groups}
            gstDefaultPercent={gstDefaultPercent}
            initial={values}
            eyebrow={plan.name}
          />
          <PlanFormDialog
            open={duplicateOpen}
            onClose={() => setDuplicateOpen(false)}
            mode="create"
            groups={groups}
            gstDefaultPercent={gstDefaultPercent}
            initial={{ ...values, name: `${plan.name} (copy)` }}
            title="Duplicate plan"
          />
          {!archived ? (
            <ArchivePlanSheet
              planId={plan.id}
              planName={plan.name}
              open={archiveOpen}
              onClose={() => setArchiveOpen(false)}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
