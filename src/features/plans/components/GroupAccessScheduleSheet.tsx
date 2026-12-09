"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { DatePicker } from "@/components/DatePicker";
import { Select } from "@/components/Select";
import { Sheet } from "@/components/Sheet";
import { addDaysToIsoDate, formatIsoDateForDisplay, todayIsoDate } from "@/core/dates/add-days";
import { AddIcon, CalendarIcon, CancelIcon, DeleteIcon, EditIcon, SaveIcon } from "@/core/ui/icons";
import { savePlanGroupAccessSchedule } from "../actions";
import type { PlanGroupAccessWindowRow, PlanGroupRow } from "../queries";
import { displayTime, overlaps, weekday, weekdays, type ScheduleSlot } from "../schedule";
import { ScheduleCalendar } from "./ScheduleCalendar";
import { clockTime, ScheduleTimeField, timeValue } from "./ScheduleTimeField";

const allowances = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120].map(minutes => ({
  value: String(minutes), label: minutes ? `${minutes} min` : "No allowance",
}));

export function GroupAccessScheduleSheet({ group, windows, open, onOpenChange }: {
  group: PlanGroupRow; windows: PlanGroupAccessWindowRow[]; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const [state, formAction, pending] = useActionState(savePlanGroupAccessSchedule, { error: null });
  const [mode, setMode] = useState(group.access_mode);
  const [early, setEarly] = useState(String(group.entry_early_minutes));
  const [late, setLate] = useState(String(group.entry_late_minutes));
  const [slots, setSlots] = useState<ScheduleSlot[]>(() => windows.map(row => ({
    key: row.id, weekday: row.weekday, start_date: row.start_date ?? null, end_date: row.end_date ?? null,
    start_time: row.start_time.slice(0, 5), end_time: row.end_time.slice(0, 5),
  })));
  const today = todayIsoDate();
  const [month, setMonth] = useState(today.slice(0, 7) + "-01");
  const [selected, setSelected] = useState<string[]>([]);
  const [start, setStart] = useState(clockTime("06:00"));
  const [end, setEnd] = useState(clockTime("08:00"));
  const [repeat, setRepeat] = useState(false);
  const [until, setUntil] = useState("");
  const [editing, setEditing] = useState<ScheduleSlot | null>(null);
  const [feedback, setFeedback] = useState("");
  const editorRef = useRef<HTMLDivElement>(null);
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending && !state.error) onOpenChange(false);
    wasPending.current = pending;
  }, [pending, state.error, onOpenChange]);

  function reset() {
    setSelected([]); setEditing(null); setRepeat(false); setUntil(""); setFeedback("");
    setStart(clockTime("06:00")); setEnd(clockTime("08:00"));
  }

  function edit(slot: ScheduleSlot) {
    const anchor = slot.start_date ?? addDaysToIsoDate(today, (slot.weekday - weekday(today) + 7) % 7);
    setEditing(slot); setSelected([anchor]); setMonth(anchor.slice(0, 7) + "-01");
    setStart(clockTime(slot.start_time)); setEnd(clockTime(slot.end_time));
    setRepeat(!slot.start_date || slot.start_date !== slot.end_date); setUntil(slot.end_date ?? "");
    setFeedback(""); editorRef.current?.focus();
  }

  function apply(): ScheduleSlot[] | null {
    const startTime = timeValue(start), endTime = timeValue(end);
    function invalid(message: string) { setFeedback(message); editorRef.current?.focus(); return null; }
    if (!selected.length) return invalid("Choose a date for this time.");
    if (!startTime || !endTime || endTime <= startTime) return invalid("Enter valid times with the end after the start.");
    if (repeat && until && selected.some(date => date > until)) return invalid("Choose an end date on or after the last selected date.");
    const result = slots.filter(slot => slot.key !== editing?.key);
    for (const date of selected) {
      const keepUnboundedStart = editing && !editing.start_date && repeat && date === addDaysToIsoDate(today, (editing.weekday - weekday(today) + 7) % 7);
      const slot = { key: crypto.randomUUID(), weekday: weekday(date), start_date: keepUnboundedStart ? null : date,
        end_date: repeat ? until || null : date, start_time: startTime, end_time: endTime };
      if (result.some(other => overlaps(other, slot))) return invalid("This time overlaps another slot. Choose a different time.");
      result.push(slot);
    }
    if (result.length > 100) return invalid("A schedule can hold up to 100 time slots.");
    setSlots(result); reset(); setFeedback("Time applied. Save the access schedule to keep it.");
    return result;
  }

  const settings = <div className="grid gap-4 text-sm">
    <div><p className="mb-1 font-semibold">Entry rule</p><Select value={mode} aria-label="Entry rule"
      options={[{ value: "unrestricted", label: "Any time during membership" }, { value: "scheduled", label: "Only during scheduled times" }]}
      onChange={value => setMode(value as typeof mode)} /></div>
    {mode === "scheduled" && <div className="grid grid-cols-2 gap-2">
      <div><p className="mb-1">Allow before</p><Select aria-label="Early entry allowance" value={early} onChange={setEarly} options={allowances} /></div>
      <div><p className="mb-1">Allow after</p><Select aria-label="Late entry allowance" value={late} onChange={setLate} options={allowances} /></div>
    </div>}
    <p className="text-xs leading-relaxed text-mute">Device enforcement requires physical verification for the exact biometric model.</p>
  </div>;

  return <Sheet open={open} onClose={() => onOpenChange(false)} title={`${group.name} schedule`} eyebrow="Door access" variant="dialog" wide={mode === "scheduled"} maxHeightClassName="max-h-[94dvh]">
    <form action={data => {
      if (mode === "scheduled" && (selected.length || editing)) {
        const result = apply();
        if (!result) return;
        data.set("windows", JSON.stringify(result));
      }
      formAction(data);
    }} className="flex min-h-0 flex-1 flex-col">
      <input type="hidden" name="groupId" value={group.id} /><input type="hidden" name="accessMode" value={mode} />
      <input type="hidden" name="entryEarlyMinutes" value={early} /><input type="hidden" name="entryLateMinutes" value={late} />
      <input type="hidden" name="windows" value={JSON.stringify(mode === "scheduled" ? slots : [])} />
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6">
      <fieldset disabled={pending} className="min-w-0">
        {mode === "scheduled" ? <>
          <p className="mb-4 text-sm text-mute">Choose dates and set when members can enter.</p>
          <div className="grid border border-line md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
            <ScheduleCalendar month={month} setMonth={setMonth} slots={slots} selected={selected} toggle={date => {
              setFeedback("");
              setSelected(current => current.includes(date) ? current.filter(item => item !== date) : [...current, date].sort());
            }} />
            <div ref={editorRef} tabIndex={-1} className="min-w-0 border-t border-line bg-sand p-4 outline-none sm:p-5 md:border-t-0 md:border-l">
              <p className="text-[10px] font-bold uppercase tracking-[.15em] text-mute">Selected date</p>
              <h3 className="my-2 font-display text-xl">{selected.length > 1 ? `${selected.length} dates selected` : selected[0] ? formatIsoDateForDisplay(selected[0]) : "Select a date"}</h3>
              <div className="my-5 grid grid-cols-2 gap-2 sm:gap-3">
                <ScheduleTimeField label="Start time" value={start} change={setStart} />
                <ScheduleTimeField label="End time" value={end} change={setEnd} />
              </div>
              <label className="flex min-h-10 items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={repeat} onChange={e => setRepeat(e.target.checked)} className="size-4 accent-accent" />Repeat weekly</label>
              {repeat && <div className="my-2"><p className="mb-1 text-sm">Repeat until</p><DatePicker confirmSelection ariaLabel="Repeat until" value={until} min={selected.at(-1)} onChange={setUntil} placeholder="No end date" size="field" /></div>}
              <button type="button" onClick={apply} disabled={!selected.length} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 bg-ink font-bold text-paper disabled:opacity-45">
                {editing ? <EditIcon aria-hidden /> : <AddIcon aria-hidden />}{editing ? "Update time" : "Add time"}
              </button>
              {(editing || selected.length > 0) && <Button type="button" size="sm" variant="text" icon={CancelIcon} onClick={reset}>Cancel selection</Button>}
              <p role="status" className="mt-2 text-xs text-accent">{feedback}</p>
              <details className="mt-4 border-t border-line pt-3"><summary className="cursor-pointer py-1 text-sm font-semibold">Access settings</summary><div className="pt-3">{settings}</div></details>
            </div>
          </div>
          <div className="mt-6 flex items-baseline justify-between gap-2 border-b border-ink pb-3"><h3 className="font-display text-lg">Scheduled times</h3>
            <span className="text-xs text-mute">{slots.length} time slot{slots.length === 1 ? "" : "s"}</span></div>
          {!slots.length && <p className="py-4 text-sm text-mute">Choose a date to add the first class time.</p>}
          {slots.map(slot => {
            const once = slot.start_date && slot.start_date === slot.end_date;
            const title = once ? formatIsoDateForDisplay(slot.start_date!) : "Every " + weekdays[slot.weekday - 1];
            return <div key={slot.key} className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 border-b border-line py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] lg:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
              <div className="row-span-2 grid h-12 w-11 place-content-center bg-sand text-center sm:row-span-1">
                {slot.start_date ? <><span className="text-[10px] font-bold uppercase text-mute">{new Date(slot.start_date).toLocaleDateString("en-GB",{month:"short",timeZone:"UTC"})}</span><b>{Number(slot.start_date.slice(-2))}</b></> : <CalendarIcon aria-hidden />}
              </div>
              <div><p className="text-sm font-bold">{title}</p>{!once && <p className="text-xs text-mute">{slot.start_date ? "From " + formatIsoDateForDisplay(slot.start_date) : "Weekly"}{slot.end_date ? " through " + formatIsoDateForDisplay(slot.end_date) : " · No end date"}</p>}</div>
              <p className="text-sm font-semibold">{displayTime(slot.start_time)} – {displayTime(slot.end_time)}</p>
              <div className="col-start-2 flex flex-wrap gap-1 lg:col-auto">
                <Button type="button" variant="text" size="sm" icon={EditIcon} aria-label={`Edit ${title} at ${displayTime(slot.start_time)}`} onClick={() => edit(slot)}>Edit</Button>
                <Button type="button" variant="text" size="sm" icon={DeleteIcon} aria-label={`Remove ${title} at ${displayTime(slot.start_time)}`}
                  onClick={() => { setSlots(slots.filter(row => row.key !== slot.key)); if (editing?.key === slot.key) reset(); }}>Remove</Button>
              </div>
            </div>;
          })}
        </> : settings}
      </fieldset>
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t border-line px-4 py-3 sm:items-end">
        {state.error && <p role="alert" className="text-sm text-accent">{state.error}</p>}
        <Button type="submit" variant="primary" icon={SaveIcon} pending={pending} pendingLabel="Saving…">Save access schedule</Button>
      </div>
    </form>
  </Sheet>;
}
