/**
 * Pure "when does this daily cron next run" helper for the Automations tab's
 * reminder-discovery "Next scan" line. Queue delivery is a separate
 * five-minute worker and deliberately is not represented by this helper.
 *
 * `hourUtc`/`minuteUtc` are literal UTC clock values — they must match the
 * pg_cron schedule string exactly (`cron.timezone` on this managed Postgres
 * is `GMT` and is a `PGC_POSTMASTER` GUC, so it cannot be changed without a
 * full server restart; see WHATSAPP_REMINDERS_CRON_UTC below for why this is
 * 22:30 UTC rather than 04:00 UTC).
 */
export function nextDailyCronRunIso(hourUtc: number, minuteUtc: number, now: Date = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minuteUtc, 0, 0));
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next.toISOString();
}

/**
 * The `discover-whatsapp-reminders` pg_cron job's actual schedule, in UTC —
 * 22:30 UTC, which is 04:00 IST (the next calendar day in UTC terms, but
 * every single day at 4am in the timezone every gym using this app actually
 * lives in). This used to be `{ hour: 4, minute: 0 }`, i.e. 4:00 UTC — which
 * is 9:30am IST, not 4:00am IST. That mismatch is exactly what made the
 * Automations tab's "Next scan" line read "4:00 am" while the job was
 * genuinely still 2.5 hours from running (see the migration this constant
 * was updated alongside for the live pg_cron job schedule fix).
 */
export const WHATSAPP_REMINDERS_CRON_UTC = { hour: 22, minute: 30 };

/** This app's WhatsApp automation infrastructure (the cron schedule, the
 * "Last scan"/"Next scan" timestamps) is anchored to IST regardless of which
 * timezone a given gym itself is configured in — there is exactly one
 * platform-level scan, not one per org timezone. Every server-rendered
 * WhatsApp automation timestamp must go through this, not a bare
 * `toLocaleString("en-IN", ...)` — without an explicit `timeZone`,
 * `toLocaleString` uses the *server's* runtime timezone (UTC on Vercel), not
 * IST, which is what silently mislabelled "9:30 am IST" as "4:00 am" before. */
export function formatIst(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
}
