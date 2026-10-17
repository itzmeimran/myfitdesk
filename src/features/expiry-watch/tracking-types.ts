export type ReminderTab = "today" | "pending" | "contacted" | "history" | "expired" | "upcoming";
export type ReminderFilter = "all" | "today" | "3" | "7" | "contacted" | "uncontacted" | "missed";
export type TrackedReminder = {
  id: string; organization_id: string; branch_id: string; member_id: string; subscription_id: string;
  member_name: string; phone_e164: string | null; avatar_path: string | null; avatar_url: string | null;
  plan_name: string; scheduled_date: string; expiry_date: string; offset_days: number;
  status: "pending" | "manual_sent" | "queued" | "accepted" | "sent" | "delivered" | "failed";
  case_status: "active" | "renewed" | "superseded" | "paused" | "archived";
  channel: "manual" | "cloud"; sent_at: string | null; sent_by: string | null; sent_by_name: string | null;
  follow_up_at: string | null; version: number; local_today: string; days_remaining: number;
  display_status: string; completed: boolean; last_reminder_at: string | null; contact_count: number;
};
export type ReminderDashboard = {
  rows: TrackedReminder[]; total: number; offsets: number[];
  counts: { today: number; sentToday: number; pendingToday: number; missed: number; pending: number; contacted: number; history: number };
};
export type ReminderEvent = {
  id: string; event_type: string; actor_name: string | null; channel: string; status: string;
  note: string | null; created_at: string; scheduled_date: string; expiry_date: string;
};
export type ReminderTimeline = { rows: ReminderEvent[]; total: number };
