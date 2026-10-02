"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  createPlan,
  createPlanGroup,
  updatePlan,
  type CreatePlanState,
} from "@/features/plans/actions";
import type { PlanGroupRow } from "@/features/plans/queries";
import { DURATION_PRESETS, durationLabel, gstAmountMinor, perMonthLabel } from "@/features/plans/pricing";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { Toggle } from "@/components/Toggle";
import { BTN_PRIMARY, BTN_SECONDARY } from "@/core/ui/button-styles";
import { AddIcon, ConfirmIcon, FolderIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { formatMinorTrimmed, toMinorUnits } from "@/core/money/format";

const initialState: CreatePlanState = { error: null };

export type PlanFormValues = {
  name: string;
  groupId: string;
  durationDays: number;
  priceRupees: string;
  gstEnabled: boolean;
  gstPercent: string;
};

const FIELD =
  "min-h-[42px] w-full border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] text-ink outline-none transition-colors placeholder:text-mute2 hover:border-mute3 focus:border-ink";

function Label({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
      {children}
    </label>
  );
}

/**
 * One form for creating, editing and duplicating a plan. Create and edit used
 * to be two near-identical components (name / group / duration / price / GST,
 * each with its own copy of the markup), which is how they drift; the only
 * real differences are which server action runs and what the fields start as.
 *
 * Duration is a row of shortcuts (1 mo / 3 mo / 6 mo / 1 yr) plus a free
 * "days" cell — a plan is stored as a number of days, so the shortcuts just
 * fill that number and the cell always shows the truth. The summary under the
 * price shows what a member will actually be asked to pay, GST included, using
 * the same maths the payment form applies.
 *
 * Group chips replace a dropdown: a gym has a handful of groups, and seeing
 * them all beats opening a list. "New group" adds one in place (without
 * leaving the plan being drafted) and selects it.
 *
 * Lays out as a scrolling body plus a footer that stays put, so it must sit in
 * a `<Sheet variant="dialog">`, which gives it a bounded height.
 */
export function PlanForm({
  mode,
  planId,
  groups,
  gstDefaultPercent,
  initial,
  onSuccess,
  onCancel,
}: {
  mode: "create" | "edit";
  planId?: string;
  groups: PlanGroupRow[];
  /** The gym's own default GST rate — what an enabled plan with no rate of
   * its own is charged. */
  gstDefaultPercent: number | null;
  initial?: Partial<PlanFormValues>;
  onSuccess?: () => void;
  onCancel: () => void;
}) {
  const [state, formAction, pending] = useActionState(mode === "edit" ? updatePlan : createPlan, initialState);
  const wasPending = useRef(false);

  // The plan's own group stays selectable even if it has since been archived,
  // or editing anything else would force moving it out as a side effect.
  const selectable = groups.filter((g) => g.status === "active" || g.id === initial?.groupId);
  const [added, setAdded] = useState<{ id: string; name: string }[]>([]);
  const chips = [
    ...selectable.map((g) => ({ id: g.id, name: g.name, archived: g.status === "archived" })),
    ...added.filter((a) => !selectable.some((g) => g.id === a.id)).map((a) => ({ ...a, archived: false })),
  ];
  const [groupId, setGroupId] = useState(
    initial?.groupId ?? selectable.find((g) => g.is_default)?.id ?? selectable[0]?.id ?? "",
  );
  const groupName = chips.find((c) => c.id === groupId)?.name ?? null;

  const [name, setName] = useState(initial?.name ?? "");
  const [days, setDays] = useState(initial?.durationDays ? String(initial.durationDays) : "");
  const [price, setPrice] = useState(initial?.priceRupees ?? "");
  const [gstEnabled, setGstEnabled] = useState(initial?.gstEnabled ?? false);
  const [gstPercent, setGstPercent] = useState(initial?.gstPercent ?? "");

  // ── inline "New group" ──────────────────────────────────────────────────
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [groupError, setGroupError] = useState<string | null>(null);
  const [groupPending, setGroupPending] = useState(false);

  async function addGroup() {
    const trimmed = newGroupName.trim();
    if (!trimmed) {
      setGroupError("Name this group.");
      return;
    }
    setGroupPending(true);
    setGroupError(null);
    try {
      const fd = new FormData();
      fd.set("name", trimmed);
      const result = await createPlanGroup({ error: null }, fd);
      if (result.error || !result.groupId) {
        setGroupError(result.error ?? "Couldn't create this group.");
        return;
      }
      setAdded((prev) => [...prev, { id: result.groupId!, name: trimmed }]);
      setGroupId(result.groupId);
      setAddingGroup(false);
      setNewGroupName("");
    } catch {
      setGroupError("Couldn't create this group. Try again.");
    } finally {
      setGroupPending(false);
    }
  }

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) onSuccess?.();
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  // ── summary ─────────────────────────────────────────────────────────────
  const priceMinor = toMinorUnits(price);
  const daysNumber = Number(days);
  const daysValid = Number.isInteger(daysNumber) && daysNumber > 0;
  const gstRate = gstEnabled
    ? gstPercent.trim() !== ""
      ? Number(gstPercent)
      : gstDefaultPercent
    : null;
  const gstMinor = priceMinor !== null ? gstAmountMinor(priceMinor, gstRate) : 0;
  const totalMinor = priceMinor !== null ? priceMinor + gstMinor : null;

  return (
    <form action={formAction} className="flex min-h-0 flex-1 flex-col">
      {mode === "edit" && planId ? <input type="hidden" name="planId" value={planId} /> : null}
      <input type="hidden" name="groupId" value={groupId} />

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-5 md:px-6">
        <div className="flex flex-col gap-2">
          <Label htmlFor="plan-name">
            Plan name
            <RequiredMark />
          </Label>
          <input
            id="plan-name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Monthly, Quarterly"
            required
            autoComplete="off"
            className={FIELD}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label>Group</Label>
          <div role="radiogroup" aria-label="Group" className="flex flex-wrap gap-2">
            {chips.map((chip) => {
              const selected = chip.id === groupId;
              return (
                <button
                  key={chip.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setGroupId(chip.id)}
                  className={`press-scale flex min-h-[38px] max-w-full items-center gap-2 border-[1.5px] px-3.5 text-[12.5px] font-bold transition-colors ${
                    selected ? "border-ink bg-ink text-paper" : "border-line bg-paper text-ink hover:border-ink"
                  }`}
                >
                  <FolderIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
                  <span className="truncate">{chip.archived ? `${chip.name} (archived)` : chip.name}</span>
                </button>
              );
            })}
            {!addingGroup ? (
              <button
                type="button"
                onClick={() => setAddingGroup(true)}
                className="press-scale flex min-h-[38px] items-center gap-2 border-[1.5px] border-dashed border-mute3 px-3.5 text-[12.5px] font-semibold text-mute transition-colors hover:border-ink hover:text-ink"
              >
                <AddIcon size={ICON_SIZE.button} aria-hidden />
                New group
              </button>
            ) : null}
          </div>

          {addingGroup ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex gap-2">
                <input
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter would otherwise submit the plan being drafted.
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void addGroup();
                    }
                  }}
                  placeholder="Group name (e.g. Zumba, Cardio)"
                  aria-label="New group name"
                  autoFocus
                  className={`${FIELD} flex-1`}
                />
                <button
                  type="button"
                  disabled={groupPending}
                  onClick={() => void addGroup()}
                  className={`${BTN_PRIMARY} min-h-[42px]`}
                >
                  {groupPending ? "Adding…" : "Add"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingGroup(false);
                    setNewGroupName("");
                    setGroupError(null);
                  }}
                  className={`${BTN_SECONDARY} min-h-[42px]`}
                >
                  Cancel
                </button>
              </div>
              {groupError ? <span className="text-[11px] font-medium text-accent">{groupError}</span> : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="plan-days">
            Duration
            <RequiredMark />
          </Label>
          {/* A 1px gap over a line-coloured ground draws every divider —
              including the one above the days cell when it wraps under the
              shortcuts on a phone — without per-cell border logic. */}
          <div
            role="radiogroup"
            aria-label="Duration shortcuts"
            className="grid grid-cols-4 gap-px border-[1.5px] border-line bg-line sm:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.5fr)]"
          >
            {DURATION_PRESETS.map((preset) => {
              const selected = daysNumber === preset.days;
              return (
                <button
                  key={preset.days}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setDays(String(preset.days))}
                  className={`flex min-h-[42px] items-center justify-center px-2 text-[12.5px] font-bold transition-colors ${
                    selected ? "bg-ink text-paper" : "bg-paper text-ink hover:bg-sand"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            <div className="col-span-4 flex min-h-[42px] items-center gap-2 bg-paper px-3 focus-within:bg-sand/40 sm:col-span-1">
              <input
                id="plan-days"
                name="durationDays"
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                placeholder="Custom"
                required
                className="min-w-0 flex-1 border-none bg-transparent text-right text-[13px] font-bold text-ink outline-none placeholder:font-normal placeholder:text-mute2 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              <span className="text-[11.5px] text-mute">days</span>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="plan-price">
            Price
            <RequiredMark />
          </Label>
          <div className="flex min-h-[42px] items-stretch border-[1.5px] border-line bg-paper transition-colors hover:border-mute3 focus-within:border-ink">
            <span
              aria-hidden
              className="flex w-11 flex-shrink-0 items-center justify-center border-r-[1.5px] border-line text-[13px] font-bold text-mute"
            >
              ₹
            </span>
            <input
              id="plan-price"
              name="priceRupees"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="0"
              required
              autoComplete="off"
              className="min-w-0 flex-1 border-none bg-transparent px-3 py-2.5 text-[13px] font-bold text-ink outline-none placeholder:font-normal placeholder:text-mute2"
            />
          </div>
        </div>

        <div className="flex flex-col gap-3 border-[1.5px] border-line px-3.5 py-3">
          <Toggle
            name="gstEnabled"
            checked={gstEnabled}
            onChange={setGstEnabled}
            label="Charge GST on this plan"
            hint={
              gstDefaultPercent !== null
                ? `Added on top of the price. The gym's default rate is ${gstDefaultPercent}%.`
                : "Added on top of the price."
            }
          />
          {gstEnabled ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="plan-gst">GST rate (%)</Label>
              <input
                id="plan-gst"
                name="gstPercent"
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={gstPercent}
                onChange={(e) => setGstPercent(e.target.value)}
                placeholder={gstDefaultPercent !== null ? `${gstDefaultPercent} (gym default)` : "e.g. 18"}
                className={FIELD}
              />
            </div>
          ) : null}
        </div>

        <div
          aria-live="polite"
          className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 bg-sand/70 px-4 py-4"
        >
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">Member pays</span>
            <span className="font-display text-[30px] leading-none tracking-[-0.025em]">
              {totalMinor !== null ? formatMinorTrimmed(totalMinor) : "—"}
            </span>
          </div>
          <div className="flex flex-col gap-0.5 text-right text-[12px] text-mute">
            {totalMinor !== null && daysValid ? (
              <span>
                {perMonthLabel(totalMinor, daysNumber)} · {durationLabel(daysNumber)}
              </span>
            ) : (
              <span>Set a price and duration</span>
            )}
            <span className="text-mute2">
              {priceMinor === null
                ? " "
                : gstEnabled && gstRate !== null && gstRate > 0
                  ? `Includes ${formatMinorTrimmed(gstMinor)} GST (${gstRate}%)`
                  : gstEnabled
                    ? "GST rate not set"
                    : "No GST"}
            </span>
          </div>
        </div>

        {state.error ? (
          <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            {state.error}
          </p>
        ) : null}
      </div>

      <div className="flex flex-shrink-0 items-center justify-between gap-3 border-t border-line px-5 py-4 md:px-6">
        <span className="hidden min-w-0 truncate text-[12px] text-mute sm:block">
          {groupName ? `Saves to ${groupName}` : "Choose a group"}
        </span>
        <div className="flex flex-1 gap-2 sm:flex-none">
          <button type="button" onClick={onCancel} className={`${BTN_SECONDARY} flex-1 sm:flex-none`}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={pending || !groupId}
            className={`${BTN_PRIMARY} flex-1 sm:flex-none`}
          >
            <ButtonLabel icon={ConfirmIcon} pending={pending}>
              {mode === "edit" ? (pending ? "Saving…" : "Save changes") : pending ? "Creating…" : "Create plan"}
            </ButtonLabel>
          </button>
        </div>
      </div>
    </form>
  );
}
