/**
 * Pure "when does this daily cron next run" helper for the Automations tab's
 * reminder-discovery "Next scan" line. Queue delivery is a separate
 * five-minute worker and deliberately is not represented by this helper.
 */
export function nextDailyCronRunIso(hourUtc: number, minuteUtc: number, now: Date = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minuteUtc, 0, 0));
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next.toISOString();
}

export const WHATSAPP_REMINDERS_CRON_UTC = { hour: 4, minute: 0 };
