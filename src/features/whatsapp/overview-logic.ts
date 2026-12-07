import type { StatusTone } from "./status-labels";
import { nextDailyCronRunIso, WHATSAPP_REMINDERS_CRON_UTC } from "./cron-schedule";
import { RECENTLY_EXPIRED_DAYS } from "@/core/membership/status";
import { todayPartsInTimeZone, zonedDayIso, zonedMidnightToUtc } from "@/core/dates/timezone";
import { resolveWhatsAppTokenExpiry } from "./connection-status";

/**
 * Everything the WhatsApp Overview tab *decides* — credit level, the
 * sent → delivered → read funnel, the credit breakdown, what needs attention,
 * the System Status stepper, the automation summary and pack badges.
 *
 * Pure on purpose (no Supabase, no React, no clock unless handed one): each
 * of these is a judgement call that is invisible to tsc/eslint/next build and
 * wrong in a different way for a gym owner if it is off by one, so they are
 * exercised directly by `npm run test:whatsapp-overview`. The data layer
 * (overview-data.ts) gathers facts; the components only render what comes out
 * of here — none of them re-derives a threshold.
 */

// ─── thresholds — the only place these numbers live ─────────────────────────

export function availableWhatsAppMessages(balance: number, creditsPerMessage: number): number {
  return Math.floor(Math.max(0, balance) / Math.max(1, creditsPerMessage));
}

/** "Low" means the balance can no longer cover this many more utility
 * messages. Rate-aware (a rate change moves it) rather than a bare credit
 * count, and equal to the 100-credit first band of the owner low-credit alert
 * at today's rate of 5. */
export const LOW_CREDIT_MESSAGE_RUNWAY = 20;

/** How far back a failed message still counts as "recent" for Attention
 * Needed and the Sending step. Failures older than this are history, not an
 * open problem. */
export const RECENT_FAILURE_WINDOW_HOURS = 72;

/** This many recent failures reads as a pattern (red) rather than a blip
 * (amber). */
export const MANY_FAILURES = 3;

/** Warn about silence only while messages are waiting. Idle workers need no
 * heartbeat in the event-driven architecture (0108). */
export const QUEUE_WORKER_STALE_MS = 15 * 60_000;

/** The expiry discovery scan runs once a day; 30h is a full day plus slack
 * for a run that lands late. */
export const DAILY_SCAN_STALE_MS = 30 * 60 * 60_000;

// ─── small shared helpers ───────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60_000;

export function relativeTime(iso: string, now: Date = new Date()): string {
  const diffMs = now.getTime() - new Date(iso).getTime();
  if (diffMs < 60_000) return "just now";
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(diffMs / (60 * 60_000));
  if (hours < 24) return `${hours} hr${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(diffMs / DAY_MS);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function ageMs(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : now.getTime() - t;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}

// ─── credits ────────────────────────────────────────────────────────────────

export type CreditLevel = "healthy" | "low" | "exhausted";

/** `exhausted` = cannot pay for even one utility message; `low` = cannot pay
 * for `LOW_CREDIT_MESSAGE_RUNWAY` more. Mirrors what the send path itself
 * refuses (consume_whatsapp_credits compares against the real rate), so the
 * page never calls a balance "fine" that the sender would reject. */
export function resolveCreditLevel(balance: number, rates: { utility: number }): CreditLevel {
  const unit = Math.max(1, rates.utility);
  if (balance < unit) return "exhausted";
  if (balance < unit * LOW_CREDIT_MESSAGE_RUNWAY) return "low";
  return "healthy";
}

export type RankedCreditPackage<T> = T & { badge: "best_value" | null };

/**
 * Flags the pack with the strictly best credits-per-rupee as "Best value".
 * Derived from the catalogue itself, so a repriced or added pack re-ranks on
 * its own. Nothing else is badged: there is no "popular" signal in the data
 * and inventing one would be a marketing claim with nothing behind it. The
 * ratio is only compared, never displayed (no ₹/credit anywhere).
 */
export function rankCreditPackages<T extends { credits: number; priceMinor: number }>(
  packages: T[],
): RankedCreditPackage<T>[] {
  const value = (p: T) => (p.priceMinor > 0 ? p.credits / p.priceMinor : 0);
  let bestIndex = -1;
  let bestValue = -Infinity;
  let tied = false;
  packages.forEach((p, i) => {
    const v = value(p);
    if (v > bestValue) {
      bestValue = v;
      bestIndex = i;
      tied = false;
    } else if (v === bestValue) {
      tied = true;
    }
  });
  const hasWinner = packages.length >= 2 && !tied;
  return packages.map((p, i) => ({ ...p, badge: hasWinner && i === bestIndex ? "best_value" : null }));
}

// ─── monthly message statistics ─────────────────────────────────────────────

export type OverviewMessageRow = {
  status: string;
  credits_used: number | null;
  origin: string | null;
  created_at: string;
};

/**
 * This month's outbound messages bucketed by the status each currently holds
 * (mutually exclusive — a `read` message is not also `delivered`). Turning
 * these into a funnel is buildMessageFunnel's job; the raw buckets stay
 * exclusive so credit and failure accounting can never double-count.
 */
export type MonthlyMessageStats = {
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  /** queued + processing — accepted by MyFitDesk, not yet handed to WhatsApp. */
  pending: number;
  /** Never attempted and never charged (out of credits). */
  notSent: number;
  creditsUsed: number;
  creditsByOrigin: Record<string, number>;
  /** Failures inside RECENT_FAILURE_WINDOW_HOURS — may pre-date the month. */
  recentFailures: number;
  lastFailedAt: string | null;
  /** True when the row scan hit its safety cap, so the figures are a floor. */
  truncated: boolean;
};

export const EMPTY_MONTHLY_STATS: MonthlyMessageStats = {
  sent: 0,
  delivered: 0,
  read: 0,
  failed: 0,
  pending: 0,
  notSent: 0,
  creditsUsed: 0,
  creditsByOrigin: {},
  recentFailures: 0,
  lastFailedAt: null,
  truncated: false,
};

export function aggregateMessageRows(
  rows: OverviewMessageRow[],
  opts: { monthStartMs: number; failureWindowStartMs: number; truncated?: boolean },
): MonthlyMessageStats {
  const stats: MonthlyMessageStats = { ...EMPTY_MONTHLY_STATS, creditsByOrigin: {}, truncated: Boolean(opts.truncated) };
  let lastFailedMs = -Infinity;

  for (const row of rows) {
    const t = Date.parse(row.created_at);
    if (Number.isNaN(t)) continue;

    if (row.status === "failed" && t >= opts.failureWindowStartMs) {
      stats.recentFailures += 1;
      if (t > lastFailedMs) {
        lastFailedMs = t;
        stats.lastFailedAt = row.created_at;
      }
    }

    if (t < opts.monthStartMs) continue;

    switch (row.status) {
      case "sent":
        stats.sent += 1;
        break;
      case "delivered":
        stats.delivered += 1;
        break;
      case "read":
        stats.read += 1;
        break;
      case "failed":
        stats.failed += 1;
        break;
      case "queued":
      case "processing":
        stats.pending += 1;
        break;
      default:
        stats.notSent += 1;
    }

    const credits = row.credits_used ?? 0;
    if (credits > 0) {
      stats.creditsUsed += credits;
      const origin = row.origin ?? "other";
      stats.creditsByOrigin[origin] = (stats.creditsByOrigin[origin] ?? 0) + credits;
    }
  }
  return stats;
}

export type MessageFunnel = {
  /** Accepted by WhatsApp: sent + delivered + read. Excludes failed/pending. */
  sent: number;
  /** Reached the phone: delivered + read. Cumulative, so it never drops when
   * a message is read. */
  delivered: number;
  read: number;
  failed: number;
  pending: number;
  notSent: number;
  /** Everything that actually went to WhatsApp: sent + failed. */
  attempted: number;
  deliveryRatePct: number | null;
  readRatePct: number | null;
  /** Nothing at all this month — no sends, failures or queued rows. */
  isEmpty: boolean;
};

/**
 * WhatsApp statuses only move forward: sent → delivered → read. Reporting the
 * raw current-status buckets makes a message that gets read look like it
 * vanished from "Delivered", so the funnel is cumulative — Sent ≥ Delivered ≥
 * Read, always — and the rates are computed off it:
 *
 *   delivery rate = delivered ÷ attempted   (of what we tried, what arrived)
 *   read rate     = read ÷ delivered        (of what arrived, what was opened)
 *
 * The old page counted `sent`-status messages as delivered in the numerator
 * and divided read by everything attempted, which understated the read rate
 * and overstated delivery.
 *
 * `deliveryTracked` is whether any delivery-status webhook has ever reached
 * this gym. Without one every message sits at "sent" forever, so a 0%
 * delivery rate would be a statement about the webhook, not the recipients —
 * the rates are withheld instead of shown wrong.
 */
export function buildMessageFunnel(stats: MonthlyMessageStats, opts: { deliveryTracked: boolean }): MessageFunnel {
  const delivered = stats.delivered + stats.read;
  const sent = stats.sent + delivered;
  const attempted = sent + stats.failed;
  const ratesUsable = attempted > 0 && (opts.deliveryTracked || delivered > 0);

  return {
    sent,
    delivered,
    read: stats.read,
    failed: stats.failed,
    pending: stats.pending,
    notSent: stats.notSent,
    attempted,
    deliveryRatePct: ratesUsable ? Math.round((delivered / attempted) * 100) : null,
    readRatePct: ratesUsable && delivered > 0 ? Math.round((stats.read / delivered) * 100) : null,
    isEmpty: attempted === 0 && stats.pending === 0 && stats.notSent === 0,
  };
}

// ─── credit usage breakdown ─────────────────────────────────────────────────

/** Owner-facing names for where a message came from. `cron_reminder` covers
 * both the before-expiry ladder and the after-expiry notice — the owner
 * thinks of those as one thing ("expiry reminders"). Birthday wishes are not
 * built, so there is deliberately no row for them. */
export const CREDIT_USAGE_LABEL: Record<string, string> = {
  cron_reminder: "Expiry reminders",
  auto_receipt: "Payment receipts",
  auto_invoice: "Product invoices",
  auto_welcome: "Member welcomes",
  bulk: "Broadcasts",
  single: "Manual messages",
  owner_notification: "Owner alerts",
};

export type CreditBreakdownRow = { key: string; label: string; credits: number; share: number };

export function buildCreditBreakdown(byOrigin: Record<string, number>): { total: number; rows: CreditBreakdownRow[] } {
  const merged = new Map<string, number>();
  for (const [origin, credits] of Object.entries(byOrigin)) {
    if (!(credits > 0) || origin === "webhook_inbound") continue;
    const key = origin in CREDIT_USAGE_LABEL ? origin : "other";
    merged.set(key, (merged.get(key) ?? 0) + credits);
  }
  const total = [...merged.values()].reduce((a, b) => a + b, 0);
  const rows = [...merged.entries()]
    .map(([key, credits]) => ({
      key,
      label: CREDIT_USAGE_LABEL[key] ?? "Other",
      credits,
      share: total > 0 ? credits / total : 0,
    }))
    .sort((a, b) => b.credits - a.credits || a.label.localeCompare(b.label));
  return { total, rows };
}

// ─── signals → attention + system status ────────────────────────────────────

export type ConnectionMode = "own_waba" | "managed" | "none";
export type AutomationBlockedReason = "not_connected" | "disabled" | "no_credits" | "unavailable";

/**
 * One fact sheet, consumed by both buildAttentionItems and buildSystemStatus
 * so the two can never describe the same situation differently. A `null`
 * group means "we couldn't load this" — every consumer must then say nothing
 * about it (or say "unknown"), never guess.
 */
export type OverviewSignals = {
  now: Date;
  connection: {
    canSend: boolean;
    mode: ConnectionMode;
    errored: boolean;
    errorText: string | null;
    businessName: string | null;
    tokenExpiresAt: string | null;
    canReconnect: boolean;
  } | null;
  automation: { enabled: boolean; blockedReason: AutomationBlockedReason | null } | null;
  credits: { balance: number; level: CreditLevel } | null;
  messages: {
    attempted: number;
    sent: number;
    recentFailures: number;
    /** YYYY-MM-DD in the gym's timezone — where History should open. */
    lastFailedDate: string | null;
  } | null;
  queue: { backlog: number; oldestDueAt?: string | null } | null;
  /** Platform-wide worker, invoked when there is due work. */
  worker: { lastRunAt: string | null } | null;
  /** `expected` = the gym has a scheduled expiry reminder switched on. */
  expiryScan: { expected: boolean; lastRunAt: string | null } | null;
  delivery: { lastEventAt: string | null; subscriptionError: string | null } | null;
};

export type AttentionTone = "warn" | "bad";
export type AttentionItem = {
  id: string;
  tone: AttentionTone;
  title: string;
  detail: string | null;
  action: { label: string; href: string } | null;
};

export const BUY_CREDITS_HREF = "#buy-credits";
const AUTOMATIONS_HREF = "/dashboard/whatsapp?tab=automations";
export const RENEW_WHATSAPP_ACCESS_HREF = "#renew-whatsapp-access";

function historyHref(status: string, date: string | null): string {
  const params = new URLSearchParams({ tab: "history", status });
  if (date) params.set("date", date);
  return `/dashboard/whatsapp?${params.toString()}`;
}

export function workerIsStale(worker: OverviewSignals["worker"], now: Date): boolean {
  const age = ageMs(worker?.lastRunAt ?? null, now);
  return age !== null && age > QUEUE_WORKER_STALE_MS;
}

function queueIsStalled(queue: OverviewSignals["queue"], worker: OverviewSignals["worker"], now: Date): boolean {
  if (!queue || queue.backlog === 0) return false;
  if (queue.oldestDueAt !== undefined) {
    const age = ageMs(queue.oldestDueAt, now);
    return age !== null && age > QUEUE_WORKER_STALE_MS;
  }
  // Before 0108, use the available legacy heartbeat signal.
  return workerIsStale(worker, now);
}

function scanIsOverdue(scan: OverviewSignals["expiryScan"], now: Date): boolean {
  if (!scan?.expected) return false;
  const age = ageMs(scan.lastRunAt, now);
  return age !== null && age > DAILY_SCAN_STALE_MS;
}

/**
 * The conditional "Attention Needed" list. Every entry is something the owner
 * can act on or at least needs to know; an unknown (never-recorded) signal is
 * not a problem, so it never appears here — it only shows in the stepper as
 * grey. Most severe first.
 */
export function buildAttentionItems(signals: OverviewSignals): AttentionItem[] {
  const { now, connection, automation, credits, messages, queue, worker, expiryScan, delivery } = signals;
  const items: AttentionItem[] = [];
  const connected = connection?.canSend === true;
  const tokenExpiry = connection?.mode === "own_waba"
    ? resolveWhatsAppTokenExpiry(connection.tokenExpiresAt, now)
    : { status: "unknown" as const, daysRemaining: null };

  if (connection && tokenExpiry.status === "expired") {
    items.push({
      id: "token-expiry",
      tone: "bad",
      title: "WhatsApp access expired",
      detail: "Reconnect your WhatsApp Business account to resume sending.",
      action: connection.canReconnect ? { label: "Reconnect WhatsApp", href: RENEW_WHATSAPP_ACCESS_HREF } : null,
    });
  } else if (connection && !connection.canSend) {
    items.push({
      id: "not-connected",
      tone: connection.errored ? "bad" : "warn",
      title: connection.errored ? "WhatsApp connection problem" : "WhatsApp isn't connected",
      detail: connection.errorText ?? "Messages can't be sent until WhatsApp is connected.",
      action: null,
    });
  } else if (connection && tokenExpiry.status === "warning") {
    items.push({
      id: "token-expiry",
      tone: "warn",
      title: "Reconnect WhatsApp soon",
      detail: `Access expires in ${tokenExpiry.daysRemaining} day${tokenExpiry.daysRemaining === 1 ? "" : "s"}. Reconnect now to avoid interrupted messages.`,
      action: connection.canReconnect ? { label: "Reconnect WhatsApp", href: RENEW_WHATSAPP_ACCESS_HREF } : null,
    });
  }

  if (credits?.level === "exhausted") {
    items.push({
      id: "credits-exhausted",
      tone: "bad",
      title: "Out of credits",
      detail: "Automatic messages are paused until you add credits.",
      action: { label: "Buy credits", href: BUY_CREDITS_HREF },
    });
  } else if (credits?.level === "low") {
    items.push({
      id: "credits-low",
      tone: "warn",
      title: "Credits running low",
      detail: `${credits.balance.toLocaleString("en-IN")} credits remaining`,
      action: { label: "Buy credits", href: BUY_CREDITS_HREF },
    });
  }

  if (connected && automation && !automation.enabled && automation.blockedReason === "disabled") {
    items.push({
      id: "automation-off",
      tone: "warn",
      title: "Automatic messages are off",
      detail: "Expiry reminders and receipts won't be sent until you turn them on.",
      action: { label: "Manage automations", href: AUTOMATIONS_HREF },
    });
  }

  if (messages && messages.recentFailures > 0) {
    const n = messages.recentFailures;
    items.push({
      id: "failed-messages",
      tone: n >= MANY_FAILURES ? "bad" : "warn",
      title: `${plural(n, "message")} couldn't be delivered`,
      detail: `In the last ${RECENT_FAILURE_WINDOW_HOURS / 24} days`,
      action: { label: "View messages", href: historyHref("failed", messages.lastFailedDate) },
    });
  }

  if (connected && queueIsStalled(queue, worker, now)) {
    const backlog = queue?.backlog ?? 0;
    items.push({
      id: "worker-stopped",
      tone: "bad",
      title: backlog > 0 ? `${plural(backlog, "message")} waiting to send` : "Automatic sending isn't running",
      detail: "Messages are taking longer than expected to send.",
      action: backlog > 0 ? { label: "View messages", href: historyHref("queued", null) } : null,
    });
  }

  if (connected && scanIsOverdue(expiryScan, now)) {
    items.push({
      id: "scan-overdue",
      tone: "bad",
      title: "Expiry reminders are overdue",
      detail: `Memberships were last checked ${relativeTime(expiryScan!.lastRunAt!, now)}.`,
      action: null,
    });
  }

  if (connected && delivery?.subscriptionError) {
    items.push({
      id: "delivery-updates",
      tone: "warn",
      title: "Delivery updates aren't coming through",
      detail: "Messages still send, but delivered and read status may be missing.",
      action: null,
    });
  }

  // bad first, stable within a tone (Array.prototype.sort is stable).
  return items.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "bad" ? -1 : 1));
}

export type SystemStepKey = "connection" | "automation" | "queue" | "sending";
export type SystemStatusStep = { key: SystemStepKey; label: string; tone: StatusTone; detail: string };
export type SystemStatus = { steps: SystemStatusStep[]; overall: StatusTone; summary: string };

const TONE_RANK: Record<StatusTone, number> = { ok: 0, unknown: 1, warn: 2, bad: 3 };

/**
 * The four owner-facing steps behind "is WhatsApp working". Each tone comes
 * from a real signal and there is no default-green: a step with nothing to
 * base a verdict on is `unknown` (grey), and a fact that could not be loaded
 * says so rather than assuming the best.
 */
export function buildSystemStatus(signals: OverviewSignals): SystemStatus {
  const { now, connection, automation, messages, queue, worker, expiryScan, delivery } = signals;
  const tokenExpiry = connection?.mode === "own_waba"
    ? resolveWhatsAppTokenExpiry(connection.tokenExpiresAt, now)
    : { status: "unknown" as const, daysRemaining: null };

  // 1 — connection
  let connectionStep: SystemStatusStep;
  if (!connection) {
    connectionStep = { key: "connection", label: "WhatsApp status unavailable", tone: "unknown", detail: "We couldn't check this just now." };
  } else if (tokenExpiry.status === "expired") {
    connectionStep = { key: "connection", label: "WhatsApp access expired", tone: "bad", detail: "Reconnect your business account to resume sending." };
  } else if (tokenExpiry.status === "warning") {
    connectionStep = {
      key: "connection",
      label: "WhatsApp access expires soon",
      tone: "warn",
      detail: `Reconnect within ${tokenExpiry.daysRemaining} day${tokenExpiry.daysRemaining === 1 ? "" : "s"} to avoid interrupted messages.`,
    };
  } else if (connection.canSend) {
    connectionStep = {
      key: "connection",
      label: "WhatsApp connected",
      tone: "ok",
      detail:
        connection.mode === "own_waba"
          ? connection.businessName
            ? `Your own WhatsApp Business number · ${connection.businessName}`
            : "Your own WhatsApp Business number"
          : "MyFitDesk shared number is active",
    };
  } else if (connection.errored) {
    connectionStep = {
      key: "connection",
      label: "Connection problem",
      tone: "bad",
      detail: connection.errorText ?? "WhatsApp needs attention.",
    };
  } else {
    connectionStep = { key: "connection", label: "WhatsApp not connected", tone: "warn", detail: "Messages can't be sent yet." };
  }

  // 2 — automation
  let automationStep: SystemStatusStep;
  if (!automation) {
    automationStep = { key: "automation", label: "Automation status unavailable", tone: "unknown", detail: "We couldn't check this just now." };
  } else if (!automation.enabled) {
    switch (automation.blockedReason) {
      case "disabled":
        automationStep = { key: "automation", label: "Automation off", tone: "warn", detail: "Automatic messages are turned off." };
        break;
      case "no_credits":
        automationStep = { key: "automation", label: "Automation paused", tone: "bad", detail: "Out of credits — add credits to resume." };
        break;
      case "not_connected":
        automationStep = { key: "automation", label: "Automation waiting", tone: "unknown", detail: "Starts once WhatsApp is connected." };
        break;
      default:
        automationStep = { key: "automation", label: "Automation status unavailable", tone: "unknown", detail: "We couldn't check this just now." };
    }
  } else if (scanIsOverdue(expiryScan, now)) {
    automationStep = {
      key: "automation",
      label: "Expiry check overdue",
      tone: "bad",
      detail: `Memberships were last checked ${relativeTime(expiryScan!.lastRunAt!, now)}.`,
    };
  } else if (!worker || !worker.lastRunAt) {
    automationStep = { key: "automation", label: "Automation ready", tone: "unknown", detail: "Waiting for the first automatic check." };
  } else if (queueIsStalled(queue, worker, now)) {
    automationStep = {
      key: "automation",
      label: "Automation not running",
      tone: "bad",
      detail: "Messages are taking longer than expected to send.",
    };
  } else {
    automationStep = { key: "automation", label: "Automation ready", tone: "ok", detail: "Messages send when they are due." };
  }

  // 3 — queue
  let queueStep: SystemStatusStep;
  if (!queue) {
    queueStep = { key: "queue", label: "Message status unavailable", tone: "unknown", detail: "We couldn't check this just now." };
  } else if (queue.backlog === 0) {
    queueStep = { key: "queue", label: "No messages waiting", tone: "ok", detail: "Nothing waiting to send" };
  } else if (queueIsStalled(queue, worker, now)) {
    queueStep = {
      key: "queue",
      label: "Messages stuck",
      tone: "bad",
      detail: `${plural(queue.backlog, "message")} taking longer than expected to send.`,
    };
  } else if (queue.oldestDueAt && Date.parse(queue.oldestDueAt) > now.getTime()) {
    queueStep = { key: "queue", label: "Messages waiting", tone: "ok", detail: "Messages will send when they are due." };
  } else if (worker?.lastRunAt) {
    queueStep = { key: "queue", label: "Messages sending", tone: "ok", detail: `${plural(queue.backlog, "message")} on the way` };
  } else {
    queueStep = { key: "queue", label: "Messages waiting", tone: "warn", detail: `${plural(queue.backlog, "message")} waiting to send` };
  }

  // 4 — sending
  let sendingStep: SystemStatusStep;
  if (!messages) {
    sendingStep = { key: "sending", label: "Sending status unavailable", tone: "unknown", detail: "We couldn't check this just now." };
  } else if (connection && !connection.canSend) {
    sendingStep = { key: "sending", label: "Sending not active", tone: "unknown", detail: "Starts once WhatsApp is connected." };
  } else if (delivery?.subscriptionError) {
    sendingStep = {
      key: "sending",
      label: "Delivery updates missing",
      tone: "bad",
      detail: "Messages send, but delivered and read status can't be received.",
    };
  } else if (messages.recentFailures > 0) {
    const n = messages.recentFailures;
    sendingStep = {
      key: "sending",
      label: n >= MANY_FAILURES ? "Sending unhealthy" : "Some messages failed",
      tone: n >= MANY_FAILURES ? "bad" : "warn",
      detail: `${plural(n, "message")} couldn't be delivered recently.`,
    };
  } else if (messages.attempted === 0) {
    sendingStep = { key: "sending", label: "No messages sent yet", tone: "unknown", detail: "Nothing has been sent this month." };
  } else if (!delivery?.lastEventAt && messages.sent === messages.attempted) {
    // Everything we sent is still parked at "sent" and WhatsApp has never
    // reported back — the messages may be fine, but nothing confirms it.
    sendingStep = {
      key: "sending",
      label: "Awaiting delivery updates",
      tone: "warn",
      detail: "Messages are sending, but no delivery updates have arrived yet.",
    };
  } else {
    sendingStep = { key: "sending", label: "Sending healthy", tone: "ok", detail: "No recent failures" };
  }

  const steps = [connectionStep, automationStep, queueStep, sendingStep];
  const overall = steps.reduce<StatusTone>((worst, s) => (TONE_RANK[s.tone] > TONE_RANK[worst] ? s.tone : worst), "ok");
  const summary =
    overall === "bad"
      ? "Something needs your attention"
      : overall === "warn"
        ? "Working, with a few things to check"
        : overall === "unknown"
          ? "No problems detected"
          : "Everything is working normally";

  return { steps, overall, summary };
}

// ─── automation summary ─────────────────────────────────────────────────────

export type AutomationSummaryItem = {
  key: "expiry" | "expired" | "receipts" | "brief";
  label: string;
  value: string;
  detail: string | null;
  paused: boolean;
};

export type AutomationSummary = {
  items: AutomationSummaryItem[];
  next: { label: string; whenText: string; at: string } | null;
};

/** "08:00:00" → "8:00 AM". Returns the input untouched if it isn't HH:MM. */
export function formatTimeOfDay(time: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!match) return time;
  const hour = Number(match[1]);
  const minute = match[2];
  const suffix = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${minute} ${suffix}`;
}

/** The next instant, strictly after `now`, at which the wall clock in
 * `timeZone` reads `time` ("HH:MM[:SS]"). */
export function nextLocalTimeInstant(now: Date, timeZone: string, time: string): Date | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!match) return null;
  const minutesIntoDay = Number(match[1]) * 60 + Number(match[2]);
  const { year, month, day } = todayPartsInTimeZone(timeZone, now);

  const today = new Date(zonedMidnightToUtc(year, month, day, timeZone).getTime() + minutesIntoDay * 60_000);
  if (today.getTime() > now.getTime()) return today;

  const tomorrow = new Date(Date.UTC(year, month - 1, day + 1));
  const midnight = zonedMidnightToUtc(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate(), timeZone);
  return new Date(midnight.getTime() + minutesIntoDay * 60_000);
}

function formatWhen(at: Date, timeZone: string, now: Date): string {
  const time = at.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone });
  const atDay = zonedDayIso(at, timeZone);
  const today = zonedDayIso(now, timeZone);
  const tomorrow = zonedDayIso(new Date(now.getTime() + DAY_MS), timeZone);
  const day =
    atDay === today
      ? "Today"
      : atDay === tomorrow
        ? "Tomorrow"
        : at.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone });
  return `${day}, ${time.toUpperCase()}`;
}

/**
 * The compact "what MyFitDesk is doing for me" list. Only automations that
 * are actually switched on appear — nothing is listed for a flow that is off,
 * and nothing for one that does not exist (birthday wishes). Member-facing
 * flows all hang off the master switch; the daily brief is the owner's own
 * and stands alone.
 */
export function buildAutomationSummary(input: {
  autoNotificationsEnabled: boolean;
  /** Why member automations can't run right now, if they can't. */
  blockedReason: AutomationBlockedReason | null;
  expiryRemindersOn: boolean;
  expiryReminderDays: number;
  expiredNoticeOn: boolean;
  /** Members expiring inside the reminder window; null = couldn't be counted. */
  upcomingExpiryCount: number | null;
  dailyBrief: { enabled: boolean; time: string } | null;
  creditBalance: number | null;
  timeZone: string;
  now: Date;
}): AutomationSummary {
  const { now, timeZone } = input;
  const items: AutomationSummaryItem[] = [];
  const memberPaused = input.blockedReason === "no_credits" || input.blockedReason === "not_connected";
  const days = Math.max(1, Math.trunc(input.expiryReminderDays));

  if (input.autoNotificationsEnabled && input.expiryRemindersOn) {
    const count = input.upcomingExpiryCount;
    items.push({
      key: "expiry",
      label: "Membership expiry",
      value: memberPaused ? "Paused" : count === null ? "On" : count === 0 ? "No one due" : plural(count, "member"),
      detail: memberPaused
        ? "Resumes once credits are added"
        : count === null
          ? `Reminders start ${plural(days, "day")} before expiry`
          : `expiring in the next ${plural(days, "day")}`,
      paused: memberPaused,
    });
  }

  if (input.autoNotificationsEnabled && input.expiredNoticeOn) {
    items.push({
      key: "expired",
      label: "Expired notice",
      value: memberPaused ? "Paused" : "Automatic",
      detail: `Sent ${plural(RECENTLY_EXPIRED_DAYS, "day")} after a membership ends`,
      paused: memberPaused,
    });
  }

  if (input.autoNotificationsEnabled) {
    items.push({
      key: "receipts",
      label: "Payment receipts",
      value: memberPaused ? "Paused" : "Automatic",
      detail: "Sent after each successful payment",
      paused: memberPaused,
    });
  }

  // "Requires a positive WhatsApp balance" — see the Automations tab.
  const briefPaused = input.creditBalance !== null && input.creditBalance <= 0;
  if (input.dailyBrief?.enabled) {
    items.push({
      key: "brief",
      label: "Owner daily brief",
      value: briefPaused ? "Paused" : formatTimeOfDay(input.dailyBrief.time),
      detail: briefPaused ? "Needs a positive credit balance" : "Daily summary sent to you",
      paused: briefPaused,
    });
  }

  const candidates: { label: string; at: Date }[] = [];
  if (input.autoNotificationsEnabled && (input.expiryRemindersOn || input.expiredNoticeOn) && !memberPaused) {
    candidates.push({
      label: "Expiry reminders",
      at: new Date(nextDailyCronRunIso(WHATSAPP_REMINDERS_CRON_UTC.hour, WHATSAPP_REMINDERS_CRON_UTC.minute, now)),
    });
  }
  if (input.dailyBrief?.enabled && !briefPaused) {
    const at = nextLocalTimeInstant(now, timeZone, input.dailyBrief.time);
    if (at) candidates.push({ label: "Daily brief", at });
  }
  candidates.sort((a, b) => a.at.getTime() - b.at.getTime());
  const soonest = candidates[0];

  return {
    items,
    next: soonest
      ? { label: soonest.label, whenText: formatWhen(soonest.at, timeZone, now), at: soonest.at.toISOString() }
      : null,
  };
}
