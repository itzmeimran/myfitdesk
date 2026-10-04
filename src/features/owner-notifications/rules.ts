import { INACTIVITY_MILESTONES } from "./config";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Meta text parameters cannot contain line breaks, tabs or repeated spaces. */
export function ownerTemplateParameter(value: string): string {
  return value.replace(/(?:\r?\n)+/g, " • ").replace(/\s+/g, " ").trim() || "—";
}

export function localDateParts(now: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    minutes: Number(value("hour")) * 60 + Number(value("minute")),
  };
}

export function isWithinDeliveryWindow(now: Date, timeZone: string, preferredTime: string, windowMinutes = 60): boolean {
  const [hour, minute] = preferredTime.split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false;
  const preferredMinutes = hour * 60 + minute;
  const currentMinutes = localDateParts(now, timeZone).minutes;
  return currentMinutes >= preferredMinutes && currentMinutes < preferredMinutes + windowMinutes;
}

export function calendarDayDifference(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00.000Z`);
  const to = Date.parse(`${toDate}T00:00:00.000Z`);
  return Math.round((to - from) / DAY_MS);
}

export type SubscriptionReminderStage = "3_days" | "2_days" | "1_day" | "expiry_day";

export function subscriptionReminderStage(daysRemaining: number): SubscriptionReminderStage | null {
  if (daysRemaining === 3) return "3_days";
  if (daysRemaining === 2) return "2_days";
  if (daysRemaining === 1) return "1_day";
  if (daysRemaining === 0) return "expiry_day";
  return null;
}

export function subscriptionReminderStatus(stage: SubscriptionReminderStage): string {
  if (stage === "expiry_day") return "Expires today";
  const days = Number(stage.split("_")[0]);
  return `${days} ${days === 1 ? "day" : "days"} remaining`;
}

export const ownerNotificationKeys = {
  dailyBrief(organizationId: string, localDate: string) {
    return `daily_breif:${organizationId}:${localDate}`;
  },
  subscriptionExpiry(organizationId: string, expiryDate: string, stage: SubscriptionReminderStage) {
    return `subscription_expiry:${organizationId}:${expiryDate}:${stage}`;
  },
  inactivity(organizationId: string, ownerUserId: string, cycleStartedAt: string, milestone: number) {
    return `owner_inactivity:${organizationId}:${ownerUserId}:${cycleStartedAt}:${milestone}`;
  },
  lowCredits(organizationId: string, creditCycle: number, threshold: number) {
    return `whatsapp_credits_low:${organizationId}:${creditCycle}:${threshold}`;
  },
} as const;

/** Net credits supplied: stable through consumption/refunds; grants reset it too. */
export function whatsappCreditCycle(balance: { balance: number; purchased_total: number; used_total: number }): number {
  return Math.max(balance.purchased_total, balance.balance + balance.used_total);
}

/** Most urgent current band only; prevents multiple alerts when a scheduler
 * first observes a balance that has already reached zero. */
export function currentCreditThreshold(balance: number, thresholds: readonly number[]): number | null {
  const normalized = [...new Set(thresholds.filter((value) => Number.isInteger(value) && value >= 0))]
    .sort((a, b) => a - b);
  return normalized.find((threshold) => balance <= threshold) ?? null;
}

/** Highest milestone reached, capped at 14. The idempotency key prevents a
 * repeat; choosing one milestone prevents catch-up spam after downtime. */
export function currentInactivityMilestone(inactiveDays: number): (typeof INACTIVITY_MILESTONES)[number] | null {
  const reached = INACTIVITY_MILESTONES.filter((milestone) => inactiveDays >= milestone);
  return reached.length ? reached[reached.length - 1] : null;
}

export function ownerDisplayName(owner: { first_name: string | null; last_name: string | null }): string {
  return [owner.first_name, owner.last_name].filter(Boolean).join(" ").trim() || "Gym Owner";
}
