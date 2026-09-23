/**
 * Pure "when does this daily cron next run" helper for the Automations tab's
 * "Next scan" line — both WhatsApp crons are fixed daily schedules in
 * vercel.json (`0 4 * * *` for whatsapp-reminders, `30 4 * * *` for
 * whatsapp-queue), so the next run is always computable, not something that
 * needs its own stored value.
 */
export function nextDailyCronRunIso(hourUtc: number, minuteUtc: number, now: Date = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minuteUtc, 0, 0));
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next.toISOString();
}

export const WHATSAPP_REMINDERS_CRON_UTC = { hour: 4, minute: 0 };
export const WHATSAPP_QUEUE_CRON_UTC = { hour: 4, minute: 30 };
