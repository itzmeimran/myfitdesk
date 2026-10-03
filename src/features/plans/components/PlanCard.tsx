"use client";

import { useState, useTransition } from "react";
import type { PlanRow, PlanGroupRow } from "../queries";
import { PlanFormDialog } from "./PlanFormDialog";
import { ArchivePlanSheet } from "./ArchivePlanSheet";
import { ActionMenu, type ActionMenuItem } from "@/components/ActionMenu";
import { unarchivePlan } from "@/features/plans/actions";
import { durationLabel, perMonthLabel, planTotalMinor } from "@/features/plans/pricing";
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
}: {
  plan: PlanRow;
  groups: PlanGroupRow[];
  members: number;
  isOwner: boolean;
  gstDefaultPercent: number | null;
}) {
  const archived = plan.status === "archived";
  const totalMinor = planTotalMinor(plan.list_price_minor, plan.gst_enabled, plan.gst_percent, gstDefaultPercent);
  const gstRate = plan.gst_enabled ? (plan.gst_percent ?? gstDefaultPercent) : null;
  const [editOpen, setEditOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [unarchiving, startUnarchive] = useTransition();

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
    <div className={`flex min-w-0 flex-col border-[1.5px] border-line bg-paper ${archived ? "opacity-75" : ""}`}>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2.5">
          <span className="min-w-0 break-words text-[13.5px] font-bold leading-snug line-clamp-2">{plan.name}</span>
          <span
            className={`flex flex-shrink-0 items-center gap-1.5 pt-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] ${
              archived ? "text-mute2" : "text-positive"
            }`}
          >
            <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${archived ? "bg-mute3" : "bg-positive"}`} />
            {plan.status}
          </span>
        </div>

        <div className="flex flex-col gap-1">
          <span className="font-display text-[28px] leading-none tracking-[-0.025em]">
            {formatMinorTrimmed(totalMinor, plan.currency)}
          </span>
          <span className="text-[11.5px] text-mute">
            {perMonthLabel(totalMinor, plan.duration_days, plan.currency)}
          </span>
          {gstRate !== null && gstRate > 0 ? (
            <span className="text-[11.5px] text-mute2">Includes {gstRate}% GST</span>
          ) : null}
        </div>

        <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-mute">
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
          <div className="flex items-center justify-between gap-2 border-t border-line bg-sand/40 px-3 py-1.5">
            <button
              type="button"
              onClick={() => setEditOpen(true)}
              className="press-scale flex min-h-[34px] items-center gap-1.5 px-1.5 text-[12px] font-bold text-ink transition-colors hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              <EditIcon size={ICON_SIZE.button} aria-hidden />
              Edit
            </button>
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
