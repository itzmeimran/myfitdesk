"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import { Sheet } from "@/components/Sheet";
import { TimePicker } from "@/components/TimePicker";
import { AddIcon, CalendarIcon, DeleteIcon, SaveIcon, WarningIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import {
  savePlanGroupAccessSchedule,
  type AccessScheduleFormState,
} from "@/features/plans/actions";
import type { PlanGroupAccessWindowRow, PlanGroupRow } from "@/features/plans/queries";

const initialState: AccessScheduleFormState = { error: null };
const DAY_OPTIONS = [
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
  { value: "7", label: "Sunday" },
];
const BUFFER_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120].map((minutes) => ({
  value: String(minutes),
  label: minutes === 0 ? "No allowance" : `${minutes} min`,
}));

type DraftWindow = { key: string; weekday: number; start_time: string; end_time: string };

function drafts(rows: PlanGroupAccessWindowRow[]): DraftWindow[] {
  return rows.map((row) => ({
    key: row.id,
    weekday: row.weekday,
    start_time: row.start_time.slice(0, 5),
    end_time: row.end_time.slice(0, 5),
  }));
}

export function GroupAccessScheduleSheet({
  group,
  windows,
  open,
  onOpenChange,
}: {
  group: PlanGroupRow;
  windows: PlanGroupAccessWindowRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, formAction, pending] = useActionState(savePlanGroupAccessSchedule, initialState);
  const [mode, setMode] = useState<"unrestricted" | "scheduled">(group.access_mode);
  const [early, setEarly] = useState(String(group.entry_early_minutes));
  const [late, setLate] = useState(String(group.entry_late_minutes));
  const [rows, setRows] = useState<DraftWindow[]>(() => drafts(windows));
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) onOpenChange(false);
    wasPending.current = pending;
  }, [onOpenChange, pending, state.error]);

  const payload = useMemo(
    () => JSON.stringify(rows.map(({ weekday, start_time, end_time }) => ({ weekday, start_time, end_time }))),
    [rows],
  );

  function addWindow() {
    const previous = rows.at(-1);
    setRows((current) => [
      ...current,
      {
        key: crypto.randomUUID(),
        weekday: previous?.weekday ?? 1,
        start_time: previous?.start_time ?? "06:00",
        end_time: previous?.end_time ?? "07:00",
      },
    ]);
  }

  function changeWindow(key: string, patch: Partial<DraftWindow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  return (
    <Sheet
      open={open}
      onClose={() => onOpenChange(false)}
      eyebrow="Door access"
      title={`${group.name} schedule`}
      variant="dialog"
      maxHeightClassName="max-h-[92%]"
    >
      <form action={formAction} className="flex min-h-0 flex-1 flex-col">
        <input type="hidden" name="groupId" value={group.id} />
        <input type="hidden" name="accessMode" value={mode} />
        <input type="hidden" name="entryEarlyMinutes" value={early} />
        <input type="hidden" name="entryLateMinutes" value={late} />
        <input type="hidden" name="windows" value={payload} />

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-5 md:px-6">
          <div className="flex items-start gap-3 border-[1.5px] border-[#d9cebf] bg-sand/55 p-3.5">
            <WarningIcon size={ICON_SIZE.nav} className="mt-0.5 flex-shrink-0 text-accent" aria-hidden />
            <div className="flex flex-col gap-1">
              <span className="text-[12.5px] font-bold">Device verification pending</span>
              <p className="text-[11.5px] leading-relaxed text-mute">
                These rules are saved safely but will not block the biometric device until that exact model passes a physical access test.
              </p>
            </div>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute">Entry rule</span>
            <Select
              value={mode}
              onChange={(value) => setMode(value as "unrestricted" | "scheduled")}
              options={[
                { value: "unrestricted", label: "Any time during membership", hint: "Best for General Gym" },
                { value: "scheduled", label: "Only during scheduled times", hint: "Best for Zumba, CrossFit or PT" },
              ]}
              aria-label="Entry rule"
            />
          </label>

          {mode === "scheduled" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute">Allow before</span>
                  <Select value={early} onChange={setEarly} options={BUFFER_OPTIONS} aria-label="Early entry allowance" />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute">Allow after</span>
                  <Select value={late} onChange={setLate} options={BUFFER_OPTIONS} aria-label="Late entry allowance" />
                </label>
              </div>

              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-mute">Weekly windows</span>
                  <Button type="button" variant="text" size="sm" icon={AddIcon} onClick={addWindow}>
                    Add time
                  </Button>
                </div>

                {rows.length === 0 ? (
                  <button
                    type="button"
                    onClick={addWindow}
                    className="flex min-h-[96px] items-center justify-center gap-2 border-[1.5px] border-dashed border-line text-[12.5px] font-bold text-mute transition-colors hover:border-ink hover:text-ink"
                  >
                    <AddIcon size={ICON_SIZE.button} aria-hidden /> Add the first class time
                  </button>
                ) : (
                  rows.map((row, index) => (
                    <div key={row.key} className="flex flex-col gap-3 border-[1.5px] border-line p-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[11px] font-bold text-mute">Window {index + 1}</span>
                        <button
                          type="button"
                          onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
                          aria-label={`Remove window ${index + 1}`}
                          className="press-scale flex h-8 w-8 items-center justify-center text-mute transition-colors hover:bg-accent/8 hover:text-accent"
                        >
                          <DeleteIcon size={ICON_SIZE.button} aria-hidden />
                        </button>
                      </div>
                      <Select
                        value={String(row.weekday)}
                        onChange={(value) => changeWindow(row.key, { weekday: Number(value) })}
                        options={DAY_OPTIONS}
                        aria-label={`Window ${index + 1} day`}
                      />
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="flex min-w-0 flex-col gap-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-mute">Starts</span>
                          <TimePicker
                            value={row.start_time}
                            onChange={(value) => changeWindow(row.key, { start_time: value })}
                            required
                            ariaLabel={`Window ${index + 1} start time`}
                          />
                        </label>
                        <label className="flex min-w-0 flex-col gap-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-mute">Ends</span>
                          <TimePicker
                            value={row.end_time}
                            onChange={(value) => changeWindow(row.key, { end_time: value })}
                            required
                            ariaLabel={`Window ${index + 1} end time`}
                          />
                        </label>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="flex items-start gap-3 border-[1.5px] border-line p-3.5">
              <CalendarIcon size={ICON_SIZE.nav} className="mt-0.5 flex-shrink-0 text-mute" aria-hidden />
              <p className="text-[12px] leading-relaxed text-mute">
                Any active membership in this group permits entry throughout its membership dates. Other scheduled plans can only add access; they never reduce this entitlement.
              </p>
            </div>
          )}

          {state.error ? (
            <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {state.error}
            </p>
          ) : null}
        </div>

        <div className="flex-shrink-0 border-t border-line px-5 py-4 md:px-6">
          <Button type="submit" variant="primary" fullWidth icon={SaveIcon} pending={pending} pendingLabel="Saving…">
            Save access schedule
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
