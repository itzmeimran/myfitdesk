import { addMonthsToIsoDate, formatIsoDateForDisplay } from "@/core/dates/add-days";
import { NextPageIcon, PrevPageIcon } from "@/core/ui/icons";
import { calendarDates, occurs, weekdays, type ScheduleSlot } from "../schedule";

export function ScheduleCalendar({ month, setMonth, selected, toggle, slots }: {
  month: string; setMonth: (month: string) => void; selected: string[];
  toggle: (date: string) => void; slots: ScheduleSlot[];
}) {
  return <section aria-label="Schedule calendar" className="min-w-0 p-3 sm:p-6">
    <div className="mb-4 flex items-center justify-between gap-2">
      <h3 className="font-display text-lg sm:text-xl">{new Date(month).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</h3>
      <div className="flex gap-1">{[-1, 1].map(step => {
        const Icon = step < 0 ? PrevPageIcon : NextPageIcon;
        return <button key={step} type="button" aria-label={step < 0 ? "Previous month" : "Next month"} onClick={() => setMonth(addMonthsToIsoDate(month, step))} className="grid size-10 place-items-center border border-line hover:bg-sand"><Icon aria-hidden /></button>;
      })}</div>
    </div>
    <div className="grid grid-cols-7 text-center">
      {weekdays.map(day => <span key={day} className="bg-sand py-2 text-[10px] font-bold uppercase tracking-wider text-mute">{day.slice(0,3)}</span>)}
      {calendarDates(month).map(date => {
        const active = selected.includes(date);
        const scheduled = slots.some(slot => occurs(slot, date));
        return <button type="button" key={date} aria-pressed={active} aria-label={formatIsoDateForDisplay(date) + (scheduled ? ", scheduled" : "")}
          onClick={() => toggle(date)} className="relative grid h-12 min-w-0 place-items-center border-b border-line hover:bg-sand/60 sm:h-14">
          <span className={`grid size-7 place-items-center text-sm font-semibold ${active ? "bg-accent text-paper" : date.slice(0,7) !== month.slice(0,7) ? "text-mute" : "text-ink"}`}>{Number(date.slice(-2))}</span>
          {scheduled && <span className="absolute bottom-1 size-1.5 rounded-full bg-accent" />}
        </button>;
      })}
    </div>
    <div className="mt-4 flex gap-5 text-xs text-mute">
      <span className="flex items-center gap-2"><i className="size-2 bg-accent" />Selected</span>
      <span className="flex items-center gap-2"><i className="size-1.5 rounded-full bg-accent" />Scheduled</span>
    </div>
  </section>;
}
