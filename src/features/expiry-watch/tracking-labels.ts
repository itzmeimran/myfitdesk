import type { ReminderEvent } from "./tracking-types";

const EVENT_LABELS: Record<string, string> = {
  scheduled: "Reminder scheduled",
  opened: "WhatsApp opened · unconfirmed",
  manual_sent: "Reminder marked sent",
  corrected: "Manual confirmation corrected",
  pending: "Pending again",
  missed: "Reminder missed",
  renewed: "Membership renewed",
  superseded: "Expiry or membership changed",
  paused: "Membership paused",
  archived: "Reminder closed",
  closed: "Reminder closed",
  active: "Reminder reopened",
  cloud_queued: "WhatsApp queued",
  cloud_accepted: "Accepted by WhatsApp · delivery unconfirmed",
  cloud_sent: "WhatsApp sent · confirmed by WhatsApp",
  cloud_delivered: "WhatsApp delivered · confirmed by WhatsApp",
  cloud_failed: "WhatsApp message failed",
  failed: "WhatsApp message failed",
  accepted: "Accepted by WhatsApp · delivery unconfirmed",
  sent: "WhatsApp sent",
  delivered: "WhatsApp delivered",
};

/** "Reminder marked sent by Asha" — the same wording the Android timeline uses. */
export function timelineLabel(event: ReminderEvent): string {
  const base = EVENT_LABELS[event.event_type] ?? "Reminder updated";
  return event.actor_name ? `${base} by ${event.actor_name}` : base;
}

/** "17 Oct, 8:16 pm" in the gym's wall-clock (IST) — timestamps are stored as UTC instants. */
export function istStamp(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

/** Staff-reminder schedules the owner can pick, matching the Android choices. */
export const REMINDER_SCHEDULES = [
  { value: "standard", label: "3 days, 1 day and expiry day", offsets: [3, 1, 0] },
  { value: "daily", label: "Every day from 3 days before expiry", offsets: [3, 2, 1, 0] },
  { value: "week", label: "7 days, 3 days, 1 day and expiry day", offsets: [7, 3, 1, 0] },
] as const;

export type ReminderScheduleKey = (typeof REMINDER_SCHEDULES)[number]["value"];

export function scheduleKeyFor(offsets: number[]): ReminderScheduleKey {
  const joined = offsets.join(",");
  if (joined === "3,2,1,0") return "daily";
  if (offsets.includes(7)) return "week";
  return "standard";
}

export const REMINDER_FILTERS = [
  { value: "all", label: "All reminders" },
  { value: "today", label: "Expiring today" },
  { value: "3", label: "Expiring within 3 days" },
  { value: "7", label: "Expiring within 7 days" },
  { value: "contacted", label: "Already contacted" },
  { value: "uncontacted", label: "Not contacted" },
  { value: "missed", label: "Missed reminders" },
] as const;
