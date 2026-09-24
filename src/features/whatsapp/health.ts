import type { WhatsAppIntegrationSummary, WhatsAppPlatformStatus } from "./queries";
import type { WhatsAppCreditRates } from "./credits";
import type { StatusTone } from "./status-labels";
import type { ResolvedWhatsAppSender } from "./server/sender-resolution";

export type HealthRow = {
  key: string;
  label: string;
  tone: StatusTone;
  /** What an owner sees — always plain language, never a raw error code or
   * stack trace (spec section 2's "don't expose sensitive infrastructure
   * information to normal gym users"). */
  detail: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;
// Both WhatsApp crons run once daily (Vercel Hobby-plan cron cap — see their
// own file comments); 30h gives a full day plus slack for a run that lands a
// little late, without waiting almost two full days to call it stuck.
const CRON_STALE_MS = 30 * 60 * 60 * 1000;

function recentEnough(iso: string | null, withinMs: number): boolean {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() < withinMs;
}

/**
 * The Health section's whole point: turn "why isn't WhatsApp working" into a
 * short, specific list instead of a generic error. Every row is computed
 * from data this module already has — nothing here is invented, and a
 * signal this app has never recorded yet (a fresh deployment, a gym that
 * hasn't sent a message) reads as "no data yet", never as a fabricated pass
 * or a false alarm.
 */
export function computeHealthRows(input: {
  integration: WhatsAppIntegrationSummary;
  sender: ResolvedWhatsAppSender;
  platformStatus: WhatsAppPlatformStatus;
  queueBacklog: number;
  creditBalance: number;
  rates: WhatsAppCreditRates;
}): HealthRow[] {
  const { integration, sender, platformStatus, queueBacklog, creditBalance, rates } = input;
  const connected = integration?.status === "connected";
  const webhookApplicable = sender.mode !== "none";

  const rows: HealthRow[] = [];

  // Three real outcomes here, matching resolveWhatsAppSender exactly: this
  // gym's own connected WABA, MyFitDesk's managed sender as a working
  // fallback (genuinely healthy, not a warning — it can send), or neither.
  rows.push(
    connected
      ? { key: "connection", label: "WhatsApp Connection", tone: "ok", detail: "Connected to your own WhatsApp Business number." }
      : sender.mode === "managed"
        ? { key: "connection", label: "WhatsApp Connection", tone: "ok", detail: "Sending via MyFitDesk's shared number." }
        : {
            key: "connection",
            label: "WhatsApp Connection",
            tone: integration?.status === "error" ? "bad" : "warn",
            detail: integration?.status === "error" ? (integration.lastError ?? "Connection error.") : "Not connected yet.",
          },
  );

  if (!webhookApplicable) {
    rows.push({ key: "webhook", label: "Webhook", tone: "unknown", detail: "Not applicable until a WhatsApp sender is available." });
  } else if (integration?.lastWebhookAt) {
    rows.push({
      key: "webhook",
      label: "Webhook",
      tone: "ok",
      detail: `Last event received ${relativeTime(integration.lastWebhookAt)}.`,
    });
  } else if (platformStatus?.managedWebhookSubscriptionError) {
    // Meta itself refused the subscription call — this app was never able
    // to ask Meta to send events here at all. Distinct from "subscribed but
    // nothing arrived yet" below, which points at a different fix (the App
    // Dashboard's own Webhook Callback URL/Verify Token).
    rows.push({
      key: "webhook",
      label: "Webhook",
      tone: "bad",
      detail: `Couldn't subscribe to delivery updates: ${platformStatus.managedWebhookSubscriptionError}`,
    });
  } else if (platformStatus?.managedWebhookSubscribedAt) {
    rows.push({
      key: "webhook",
      label: "Webhook",
      tone: "warn",
      detail: `Subscribed ${relativeTime(platformStatus.managedWebhookSubscribedAt)}, but no events received yet — check the Webhook Callback URL is configured in the Meta App Dashboard.`,
    });
  } else {
    rows.push({ key: "webhook", label: "Webhook", tone: "unknown", detail: "No delivery-status events received yet." });
  }

  if (platformStatus?.lastQueueDrainAt) {
    rows.push({
      key: "worker",
      label: "Automation Worker",
      tone: recentEnough(platformStatus.lastQueueDrainAt, CRON_STALE_MS) ? "ok" : "bad",
      detail: recentEnough(platformStatus.lastQueueDrainAt, CRON_STALE_MS)
        ? `Last ran ${relativeTime(platformStatus.lastQueueDrainAt)}.`
        : `Hasn't run since ${relativeTime(platformStatus.lastQueueDrainAt)} — expected daily.`,
    });
  } else {
    rows.push({ key: "worker", label: "Automation Worker", tone: "unknown", detail: "No run recorded yet." });
  }

  if (platformStatus?.lastReminderCronAt) {
    rows.push({
      key: "cron",
      label: "Expiry Cron",
      tone: recentEnough(platformStatus.lastReminderCronAt, CRON_STALE_MS) ? "ok" : "bad",
      detail: recentEnough(platformStatus.lastReminderCronAt, CRON_STALE_MS)
        ? `Last scanned ${relativeTime(platformStatus.lastReminderCronAt)}.`
        : `Hasn't scanned since ${relativeTime(platformStatus.lastReminderCronAt)} — expected daily.`,
    });
  } else {
    rows.push({ key: "cron", label: "Expiry Cron", tone: "unknown", detail: "No run recorded yet." });
  }

  if (queueBacklog === 0) {
    rows.push({ key: "queue", label: "Queue", tone: "ok", detail: "Nothing waiting to send." });
  } else {
    const workerHealthy = recentEnough(platformStatus?.lastQueueDrainAt ?? null, 2 * 60 * 60 * 1000);
    rows.push({
      key: "queue",
      label: "Queue",
      tone: workerHealthy ? "warn" : "bad",
      detail: workerHealthy
        ? `${queueBacklog} message${queueBacklog === 1 ? "" : "s"} waiting — draining normally.`
        : `${queueBacklog} message${queueBacklog === 1 ? "" : "s"} stuck — the worker hasn't run recently.`,
    });
  }

  rows.push(
    creditBalance >= rates.utility
      ? { key: "credits", label: "Credits", tone: "ok", detail: `${creditBalance.toLocaleString("en-IN")} available.` }
      : { key: "credits", label: "Credits", tone: "warn", detail: "Balance can't cover even one more message." },
  );

  return rows;
}

function relativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 60_000) return "just now";
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(diffMs / (60 * 60_000));
  if (hours < 24) return `${hours} hr${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(diffMs / DAY_MS);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
