/**
 * Plain text for the manual "message on WhatsApp" deep link — a `wa.me`
 * link, same mechanism as RemindSheet/Overview's own reminder links: no
 * backend call, no credits, opens whatever WhatsApp client the person
 * clicking it has. This is the free path; the automated, credit-based
 * message (whatsapp_integrations.expired_reminder_enabled /
 * expiry_reminder_enabled, see features/whatsapp/expiry-reminders.ts) is
 * separate and uses Meta-approved templates instead of free text.
 */

/** "2 days ago" / "yesterday" / "today" / "tomorrow" / "in 3 days" — always
 * from the signed day count the Expiry Watch queries already compute, never
 * re-derived from a raw date. */
export function relativeDayLabel(daysFromToday: number): string {
  if (daysFromToday === 0) return "today";
  if (daysFromToday === 1) return "tomorrow";
  if (daysFromToday === -1) return "yesterday";
  return daysFromToday > 0 ? `in ${daysFromToday} days` : `${-daysFromToday} days ago`;
}

export function buildExpiryWatchWhatsAppLink(phoneE164: string, message: string): string {
  const digits = phoneE164.replace(/[^0-9]/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function buildExpiredMessage(memberName: string, gymName: string, endDateLabel: string): string {
  return `Hi ${memberName}, your membership at ${gymName} expired on ${endDateLabel}. Please renew to continue your workouts.`;
}

export function buildExpiringMessage(
  memberName: string,
  gymName: string,
  endDateLabel: string,
  daysFromToday: number,
): string {
  const when = daysFromToday === 0 ? "today" : daysFromToday === 1 ? "tomorrow" : `on ${endDateLabel}`;
  return `Hi ${memberName}, your membership at ${gymName} is expiring ${when}. Renew soon to avoid any interruption.`;
}
