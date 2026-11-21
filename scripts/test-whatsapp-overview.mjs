/**
 * The WhatsApp Overview tab's decisions: credit level, the sent → delivered →
 * read funnel, the credit breakdown, Attention Needed, the System Status
 * stepper, the automation summary and the pack badges.
 *
 * Run: `npm run test:whatsapp-overview`
 *
 * Each of these is a judgement call that tsc/eslint/next build cannot see and
 * that misleads a gym owner in its own way when off:
 *
 *  * The funnel must be cumulative. WhatsApp statuses only move forward, so if
 *    "Delivered" counted only messages still *at* delivered, every message that
 *    got read would vanish from it and Sent < Delivered + Read would look like
 *    an arithmetic error. The old page also divided read by everything tried
 *    and counted `sent` messages as delivered.
 *  * Nothing may default to green. A signal that was never recorded is grey,
 *    and a section that failed to load says nothing rather than "all clear".
 *  * "Low credits" must follow the real rate, and an exhausted balance must be
 *    a stronger state than a low one.
 *
 * All of it is pure, so it runs with no database, network or clock (time is
 * passed in).
 */
import assert from "node:assert/strict";
import {
  aggregateMessageRows,
  buildAttentionItems,
  buildAutomationSummary,
  buildCreditBreakdown,
  buildMessageFunnel,
  buildSystemStatus,
  EMPTY_MONTHLY_STATS,
  formatTimeOfDay,
  LOW_CREDIT_MESSAGE_RUNWAY,
  MANY_FAILURES,
  nextLocalTimeInstant,
  rankCreditPackages,
  resolveCreditLevel,
} from "@/features/whatsapp/overview-logic";
import { resolveWhatsAppConnectionStatus, resolveWhatsAppTokenExpiry } from "@/features/whatsapp/connection-status";

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

const NOW = new Date("2026-09-30T06:00:00Z"); // 11:30 IST
const MIN = 60_000;
const HOUR = 60 * MIN;
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();
const RATES = { utility: 5, marketing: 12, authentication: 1 };

/** A fully healthy fact sheet; each test breaks exactly one thing. */
function signals(over = {}) {
  return {
    now: NOW,
    connection: { canSend: true, mode: "managed", errored: false, errorText: null, businessName: null, tokenExpiresAt: null, canReconnect: false },
    automation: { enabled: true, blockedReason: null },
    credits: { balance: 24_827, level: "healthy" },
    messages: { attempted: 40, sent: 2, recentFailures: 0, lastFailedDate: null },
    queue: { backlog: 0 },
    worker: { lastRunAt: ago(30_000) },
    expiryScan: { expected: true, lastRunAt: ago(3 * HOUR) },
    delivery: { lastEventAt: ago(10 * MIN), subscriptionError: null },
    ...over,
  };
}

const ids = (items) => items.map((i) => i.id);
const step = (status, key) => status.steps.find((s) => s.key === key);

// ─── credit level ───────────────────────────────────────────────────────────

test("credit level: a healthy balance is healthy", () => {
  assert.equal(resolveCreditLevel(24_827, RATES), "healthy");
});
test("credit level: low is below rate × runway, and the boundary itself is healthy", () => {
  const edge = RATES.utility * LOW_CREDIT_MESSAGE_RUNWAY; // 100
  assert.equal(resolveCreditLevel(edge, RATES), "healthy");
  assert.equal(resolveCreditLevel(edge - 1, RATES), "low");
  assert.equal(resolveCreditLevel(RATES.utility, RATES), "low");
});
test("credit level: exhausted means not even one utility message — stronger than low", () => {
  assert.equal(resolveCreditLevel(RATES.utility - 1, RATES), "exhausted");
  assert.equal(resolveCreditLevel(0, RATES), "exhausted");
});
test("credit level: follows the configured rate, not a fixed credit count", () => {
  assert.equal(resolveCreditLevel(100, { utility: 10 }), "low"); // 100 < 10 × 20
  assert.equal(resolveCreditLevel(100, { utility: 5 }), "healthy");
  assert.equal(resolveCreditLevel(5, { utility: 0 }), "low", "a zero rate cannot divide or wrongly flag exhausted");
});

// ─── pack badges ────────────────────────────────────────────────────────────

test("packs: best value is the strictly best credits-per-rupee, whatever the order", () => {
  const packs = [
    { id: "a", credits: 1000, priceMinor: 39900 },
    { id: "b", credits: 10000, priceMinor: 180000 },
    { id: "c", credits: 5000, priceMinor: 100000 },
  ];
  const ranked = rankCreditPackages(packs);
  assert.deepEqual(
    ranked.map((p) => p.badge),
    [null, "best_value", null],
  );
});
test("packs: no badge for a lone pack or a tie", () => {
  assert.equal(rankCreditPackages([{ credits: 5000, priceMinor: 100000 }])[0].badge, null);
  const tied = rankCreditPackages([
    { credits: 1000, priceMinor: 10000 },
    { credits: 2000, priceMinor: 20000 },
  ]);
  assert.deepEqual(tied.map((p) => p.badge), [null, null]);
  assert.deepEqual(rankCreditPackages([]), []);
});

// ─── aggregation ────────────────────────────────────────────────────────────

const monthStartMs = Date.parse("2026-08-31T18:30:00.000Z"); // 1 Sept, IST
const failureWindowStartMs = NOW.getTime() - 72 * HOUR;
const row = (status, extra = {}) => ({ status, credits_used: 5, origin: "cron_reminder", created_at: ago(HOUR), ...extra });
const agg = (rows) => aggregateMessageRows(rows, { monthStartMs, failureWindowStartMs });

test("aggregate: buckets are exclusive and pending covers queued + processing", () => {
  const s = agg([row("sent"), row("delivered"), row("delivered"), row("read"), row("failed"), row("queued"), row("processing"), row("skipped")]);
  assert.equal(s.sent, 1);
  assert.equal(s.delivered, 2);
  assert.equal(s.read, 1);
  assert.equal(s.failed, 1);
  assert.equal(s.pending, 2);
  assert.equal(s.notSent, 1);
});
test("aggregate: rows before this month are excluded from the month, but a recent failure still counts", () => {
  const oldFailureInWindow = row("failed", { created_at: new Date(monthStartMs - HOUR).toISOString() });
  const tooOld = row("failed", { created_at: new Date(monthStartMs - 100 * HOUR).toISOString() });
  // Put "now" right after the month boundary so the window reaches back across it.
  const s = aggregateMessageRows([oldFailureInWindow, tooOld, row("sent")], {
    monthStartMs,
    failureWindowStartMs: monthStartMs - 5 * HOUR,
  });
  assert.equal(s.failed, 0, "last month's failure is not this month's");
  assert.equal(s.recentFailures, 1, "…but it is still a recent failure");
  assert.equal(s.sent, 1);
});
test("aggregate: credits sum by origin and total matches the sum of origins", () => {
  const s = agg([
    row("delivered", { credits_used: 5, origin: "cron_reminder" }),
    row("read", { credits_used: 5, origin: "auto_receipt" }),
    row("sent", { credits_used: 12, origin: "bulk" }),
    row("skipped", { credits_used: 0, origin: "bulk" }),
  ]);
  assert.equal(s.creditsUsed, 22);
  assert.deepEqual(s.creditsByOrigin, { cron_reminder: 5, auto_receipt: 5, bulk: 12 });
  assert.equal(Object.values(s.creditsByOrigin).reduce((a, b) => a + b, 0), s.creditsUsed);
});
test("aggregate: the latest failure is remembered; malformed dates are skipped", () => {
  const newest = ago(2 * HOUR);
  const s = agg([row("failed", { created_at: ago(30 * HOUR) }), row("failed", { created_at: newest }), row("sent", { created_at: "not-a-date" })]);
  assert.equal(s.recentFailures, 2);
  assert.equal(s.lastFailedAt, newest);
  assert.equal(s.sent, 0);
});
test("aggregate: an empty month is all zeros and does not share state with the constant", () => {
  const s = agg([]);
  assert.deepEqual({ ...s }, { ...EMPTY_MONTHLY_STATS });
  s.creditsByOrigin.x = 1;
  assert.deepEqual(EMPTY_MONTHLY_STATS.creditsByOrigin, {});
});

// ─── funnel ─────────────────────────────────────────────────────────────────

const stats = (over) => ({ ...EMPTY_MONTHLY_STATS, creditsByOrigin: {}, ...over });

test("funnel: is cumulative — Sent ≥ Delivered ≥ Read, always", () => {
  const f = buildMessageFunnel(stats({ sent: 2, delivered: 10, read: 30, failed: 3 }), { deliveryTracked: true });
  assert.equal(f.sent, 42);
  assert.equal(f.delivered, 40);
  assert.equal(f.read, 30);
  assert.ok(f.sent >= f.delivered && f.delivered >= f.read);
});
test("funnel: a delivered message that is then read does not drop out of Delivered", () => {
  const before = buildMessageFunnel(stats({ delivered: 1 }), { deliveryTracked: true });
  const after = buildMessageFunnel(stats({ read: 1 }), { deliveryTracked: true });
  assert.equal(before.delivered, 1);
  assert.equal(after.delivered, 1, "moving delivered → read must not change Delivered");
  assert.equal(after.sent, before.sent);
});
test("funnel: rates — delivery is of attempted, read is of delivered", () => {
  const f = buildMessageFunnel(stats({ sent: 10, delivered: 20, read: 60, failed: 10 }), { deliveryTracked: true });
  assert.equal(f.attempted, 100);
  assert.equal(f.deliveryRatePct, 80); // 80 delivered of 100 tried
  assert.equal(f.readRatePct, 75); // 60 of the 80 that arrived
});
test("funnel: failed messages are not 'sent', and pending ones are not counted anywhere in the rates", () => {
  const f = buildMessageFunnel(stats({ delivered: 4, failed: 4, pending: 50, notSent: 7 }), { deliveryTracked: true });
  assert.equal(f.sent, 4);
  assert.equal(f.attempted, 8);
  assert.equal(f.deliveryRatePct, 50);
  assert.equal(f.pending, 50);
  assert.equal(f.notSent, 7);
});
test("funnel: rates are withheld, not shown as 0%, when delivery updates have never arrived", () => {
  const f = buildMessageFunnel(stats({ sent: 25 }), { deliveryTracked: false });
  assert.equal(f.sent, 25);
  assert.equal(f.deliveryRatePct, null);
  assert.equal(f.readRatePct, null);
});
test("funnel: …but real data proves tracking works even if the flag says otherwise", () => {
  const f = buildMessageFunnel(stats({ sent: 5, delivered: 5 }), { deliveryTracked: false });
  assert.equal(f.deliveryRatePct, 50);
});
test("funnel: a tracked gym with sends but no reads reports 0% read, no divide-by-zero anywhere", () => {
  const f = buildMessageFunnel(stats({ delivered: 10 }), { deliveryTracked: true });
  assert.equal(f.readRatePct, 0);
  const none = buildMessageFunnel(stats({ failed: 4 }), { deliveryTracked: true });
  assert.equal(none.deliveryRatePct, 0);
  assert.equal(none.readRatePct, null, "nothing was delivered, so a read rate has no meaning");
});
test("funnel: an empty month is flagged empty with no rates; queued-only is not empty", () => {
  const empty = buildMessageFunnel(stats({}), { deliveryTracked: true });
  assert.equal(empty.isEmpty, true);
  assert.equal(empty.deliveryRatePct, null);
  assert.equal(buildMessageFunnel(stats({ pending: 1 }), { deliveryTracked: true }).isEmpty, false);
  assert.equal(buildMessageFunnel(stats({ notSent: 1 }), { deliveryTracked: true }).isEmpty, false);
});

// ─── credit breakdown ───────────────────────────────────────────────────────

test("breakdown: owner-friendly labels, sorted by spend, shares sum to 1", () => {
  const b = buildCreditBreakdown({ auto_receipt: 45, cron_reminder: 65, bulk: 60, single: 13 });
  assert.equal(b.total, 183);
  assert.deepEqual(b.rows.map((r) => r.label), ["Expiry reminders", "Broadcasts", "Payment receipts", "Manual messages"]);
  assert.ok(Math.abs(b.rows.reduce((a, r) => a + r.share, 0) - 1) < 1e-9);
});
test("breakdown: zero-credit origins (owner alerts) and inbound never appear", () => {
  const b = buildCreditBreakdown({ owner_notification: 0, webhook_inbound: 9, bulk: 12 });
  assert.deepEqual(b.rows.map((r) => r.key), ["bulk"]);
  assert.equal(b.total, 12);
});
test("breakdown: an unknown origin is grouped as Other, not dropped or mislabelled", () => {
  const b = buildCreditBreakdown({ bulk: 10, brand_new_kind: 5, another: 5 });
  const other = b.rows.find((r) => r.key === "other");
  assert.equal(other.credits, 10);
  assert.equal(other.label, "Other");
});
test("breakdown: no usage is an empty, total-zero result", () => {
  assert.deepEqual(buildCreditBreakdown({}), { total: 0, rows: [] });
});

// ─── attention needed ───────────────────────────────────────────────────────

test("attention: a fully healthy gym has nothing to report", () => {
  assert.deepEqual(buildAttentionItems(signals()), []);
});
test("attention: an unknown signal is not a problem — nothing loaded, nothing reported", () => {
  const blank = signals({ connection: null, automation: null, credits: null, messages: null, queue: null, worker: null, expiryScan: null, delivery: null });
  assert.deepEqual(buildAttentionItems(blank), []);
});
test("attention: exhausted credits are red with a Buy credits action; low is amber with the real balance", () => {
  const out = buildAttentionItems(signals({ credits: { balance: 2, level: "exhausted" } }));
  assert.equal(out[0].id, "credits-exhausted");
  assert.equal(out[0].tone, "bad");
  assert.equal(out[0].action.label, "Buy credits");
  const low = buildAttentionItems(signals({ credits: { balance: 320, level: "low" } }));
  assert.equal(low[0].tone, "warn");
  assert.match(low[0].detail, /320 credits remaining/);
  assert.equal(low[0].action.href, "#buy-credits");
});
test("attention: healthy credits never produce a buy prompt", () => {
  assert.ok(!ids(buildAttentionItems(signals())).some((id) => id.startsWith("credits")));
});
test("attention: disconnected WhatsApp, with and without a connection error", () => {
  const off = buildAttentionItems(signals({ connection: { canSend: false, mode: "none", errored: false, errorText: null, businessName: null } }));
  assert.equal(off[0].id, "not-connected");
  assert.equal(off[0].tone, "warn");
  const err = buildAttentionItems(signals({ connection: { canSend: false, mode: "none", errored: true, errorText: "Token expired", businessName: null } }));
  assert.equal(err[0].tone, "bad");
  assert.equal(err[0].detail, "Token expired");
});
test("token expiry: warns at 14 days, expires at the instant, and ignores missing dates", () => {
  assert.equal(resolveWhatsAppTokenExpiry(null, NOW).status, "unknown");
  assert.equal(resolveWhatsAppTokenExpiry(new Date(NOW.getTime() + 14 * 24 * HOUR + 1).toISOString(), NOW).status, "healthy");
  assert.deepEqual(resolveWhatsAppTokenExpiry(new Date(NOW.getTime() + 14 * 24 * HOUR).toISOString(), NOW), { status: "warning", daysRemaining: 14 });
  assert.equal(resolveWhatsAppTokenExpiry(NOW.toISOString(), NOW).status, "expired");
});
test("connection status: own-number expiry becomes plain-language reconnection state", () => {
  const integration = { status: "connected", businessName: "Iron Gym", tokenExpiresAt: ago(MIN) };
  const sender = { mode: "own_waba", phoneNumberId: "not-shown", accessToken: "not-shown" };
  const status = resolveWhatsAppConnectionStatus(integration, sender, NOW);
  assert.equal(status.canSend, false);
  assert.equal(status.label, "Reconnect needed");
  assert.doesNotMatch(`${status.label} ${status.detail}`, /token|waba|webhook/i);
});
test("attention: expiring own-number access offers reconnection without technical identifiers", () => {
  const connection = {
    canSend: true, mode: "own_waba", errored: false, errorText: null, businessName: "Iron Gym",
    tokenExpiresAt: new Date(NOW.getTime() + 3 * 24 * HOUR).toISOString(), canReconnect: true,
  };
  const warning = buildAttentionItems(signals({ connection }));
  assert.equal(warning[0].id, "token-expiry");
  assert.equal(warning[0].tone, "warn");
  assert.equal(warning[0].action.href, "#renew-whatsapp-access");
  assert.doesNotMatch(`${warning[0].title} ${warning[0].detail}`, /token|waba|webhook/i);

  const expired = buildAttentionItems(signals({ connection: { ...connection, canSend: false, tokenExpiresAt: ago(MIN) } }));
  assert.equal(expired[0].id, "token-expiry");
  assert.equal(expired[0].tone, "bad");
  assert.equal(expired.filter((item) => item.id === "not-connected").length, 0, "one specific warning replaces the generic disconnected warning");
});
test("status: token monitoring applies only to a gym's own WhatsApp number", () => {
  const own = { canSend: true, mode: "own_waba", errored: false, errorText: null, businessName: null, tokenExpiresAt: new Date(NOW.getTime() + 2 * 24 * HOUR).toISOString(), canReconnect: false };
  assert.equal(step(buildSystemStatus(signals({ connection: own })), "connection").tone, "warn");
  const managed = { ...own, mode: "managed" };
  assert.equal(step(buildSystemStatus(signals({ connection: managed })), "connection").tone, "ok");
});
test("attention: automation switched off links to Automations; it is not raised while disconnected", () => {
  const off = buildAttentionItems(signals({ automation: { enabled: false, blockedReason: "disabled" } }));
  assert.equal(off[0].id, "automation-off");
  assert.equal(off[0].action.href, "/dashboard/whatsapp?tab=automations");
  const disconnected = buildAttentionItems(
    signals({
      connection: { canSend: false, mode: "none", errored: false, errorText: null, businessName: null },
      automation: { enabled: false, blockedReason: "not_connected" },
    }),
  );
  assert.ok(!ids(disconnected).includes("automation-off"), "the connection item already says it");
});
test("attention: failed messages — one is amber, a pattern is red, and the link opens the right day", () => {
  const one = buildAttentionItems(signals({ messages: { attempted: 9, sent: 0, recentFailures: 1, lastFailedDate: "2026-09-29" } }));
  assert.equal(one[0].tone, "warn");
  assert.match(one[0].title, /^1 message couldn't be delivered$/);
  const many = buildAttentionItems(signals({ messages: { attempted: 9, sent: 0, recentFailures: MANY_FAILURES, lastFailedDate: "2026-09-29" } }));
  assert.equal(many[0].tone, "bad");
  assert.match(many[0].title, /^3 messages couldn't be delivered$/);
  const url = new URL(many[0].action.href, "https://x.test");
  assert.equal(url.searchParams.get("tab"), "history");
  assert.equal(url.searchParams.get("status"), "failed");
  assert.equal(url.searchParams.get("date"), "2026-09-29");
});
test("attention: a stale worker warns with a backlog, while an idle worker is healthy", () => {
  const stuck = buildAttentionItems(signals({ worker: { lastRunAt: ago(2 * HOUR) }, queue: { backlog: 4 } }));
  assert.equal(stuck[0].id, "worker-stopped");
  assert.match(stuck[0].title, /4 messages waiting to send/);
  const idle = buildAttentionItems(signals({ worker: { lastRunAt: ago(2 * HOUR) }, queue: { backlog: 0 } }));
  assert.deepEqual(idle, [], "idle event-driven workers need no heartbeat");
  assert.deepEqual(buildAttentionItems(signals({ worker: { lastRunAt: ago(14 * MIN) }, queue: { backlog: 4 } })), []);
  assert.deepEqual(buildAttentionItems(signals({ worker: { lastRunAt: null }, queue: { backlog: 4 } })), [], "never-recorded is unknown, not a fault");
});
test("attention: an overdue expiry scan is raised only when reminders are actually on", () => {
  const overdue = buildAttentionItems(signals({ expiryScan: { expected: true, lastRunAt: ago(40 * HOUR) } }));
  assert.equal(overdue[0].id, "scan-overdue");
  assert.deepEqual(buildAttentionItems(signals({ expiryScan: { expected: false, lastRunAt: ago(400 * HOUR) } })), []);
  assert.deepEqual(buildAttentionItems(signals({ expiryScan: { expected: true, lastRunAt: ago(29 * HOUR) } })), []);
});
test("attention: future jobs and new due work do not inherit an idle worker outage", () => {
  const oldWorker = { lastRunAt: ago(3 * HOUR) };
  for (const oldestDueAt of [new Date(NOW.getTime()+HOUR).toISOString(), ago(MIN)]) {
    assert.deepEqual(buildAttentionItems(signals({worker:oldWorker,queue:{backlog:1,oldestDueAt}})),[]);
  }
});
test("attention: overdue tenant work is detected even if another tenant's worker just ran", () => {
  const attention = buildAttentionItems(signals({queue:{backlog:2,oldestDueAt:ago(30*MIN)}}));
  assert.equal(attention[0].id,'worker-stopped');
});
test("attention: a webhook subscription error is amber and explains the consequence", () => {
  const out = buildAttentionItems(signals({ delivery: { lastEventAt: null, subscriptionError: "Invalid token" } }));
  assert.equal(out[0].id, "delivery-updates");
  assert.equal(out[0].tone, "warn");
});
test("attention: worst first, stable within a tone", () => {
  const out = buildAttentionItems(
    signals({
      credits: { balance: 300, level: "low" }, // warn
      messages: { attempted: 9, sent: 0, recentFailures: 5, lastFailedDate: null }, // bad
      delivery: { lastEventAt: null, subscriptionError: "x" }, // warn
    }),
  );
  assert.deepEqual(out.map((i) => i.tone), ["bad", "warn", "warn"]);
  assert.deepEqual(ids(out), ["failed-messages", "credits-low", "delivery-updates"]);
});

// ─── system status ──────────────────────────────────────────────────────────

test("status: a healthy system is four greens and says so", () => {
  const s = buildSystemStatus(signals());
  assert.deepEqual(s.steps.map((x) => x.tone), ["ok", "ok", "ok", "ok"]);
  assert.equal(s.overall, "ok");
  assert.equal(s.summary, "Everything is working normally");
  assert.equal(step(s, "connection").detail, "MyFitDesk shared number is active");
  assert.equal(step(s, "automation").detail, "Messages send when they are due.");
  assert.equal(step(s, "queue").detail, "Nothing waiting to send");
});
test("status: nothing is green by default — a brand-new gym reads grey where there is no evidence", () => {
  const s = buildSystemStatus(
    signals({
      messages: { attempted: 0, sent: 0, recentFailures: 0, lastFailedDate: null },
      worker: { lastRunAt: null },
      delivery: { lastEventAt: null, subscriptionError: null },
    }),
  );
  assert.equal(step(s, "automation").tone, "unknown");
  assert.equal(step(s, "sending").tone, "unknown");
  assert.equal(step(s, "sending").label, "No messages sent yet");
  assert.notEqual(s.summary, "Everything is working normally");
});
test("status: when a section failed to load its step is unknown and says so — never green", () => {
  const s = buildSystemStatus(signals({ connection: null, automation: null, queue: null, messages: null }));
  assert.deepEqual(s.steps.map((x) => x.tone), ["unknown", "unknown", "unknown", "unknown"]);
  assert.ok(s.steps.every((x) => /unavailable/.test(x.label)));
});
test("status: disconnected is amber, errored is red, and downstream steps are grey not green", () => {
  const off = buildSystemStatus(
    signals({
      connection: { canSend: false, mode: "none", errored: false, errorText: null, businessName: null },
      automation: { enabled: false, blockedReason: "not_connected" },
    }),
  );
  assert.equal(step(off, "connection").tone, "warn");
  assert.equal(step(off, "automation").tone, "unknown");
  assert.equal(step(off, "sending").tone, "unknown");
  const err = buildSystemStatus(signals({ connection: { canSend: false, mode: "none", errored: true, errorText: "Bad token", businessName: null } }));
  assert.equal(step(err, "connection").tone, "bad");
  assert.equal(step(err, "connection").detail, "Bad token");
});
test("status: own WABA mode names the business", () => {
  const s = buildSystemStatus(signals({ connection: { canSend: true, mode: "own_waba", errored: false, errorText: null, businessName: "Iron Gym" } }));
  assert.match(step(s, "connection").detail, /Iron Gym/);
});
test("status: automation — off is amber, out of credits is red, worker silent is red, overdue scan is red", () => {
  assert.equal(step(buildSystemStatus(signals({ automation: { enabled: false, blockedReason: "disabled" } })), "automation").tone, "warn");
  assert.equal(step(buildSystemStatus(signals({ automation: { enabled: false, blockedReason: "no_credits" } })), "automation").tone, "bad");
  assert.equal(step(buildSystemStatus(signals({ worker: { lastRunAt: ago(3 * HOUR) }, queue: { backlog: 4 } })), "automation").tone, "bad");
  assert.equal(step(buildSystemStatus(signals({ worker: { lastRunAt: ago(3 * HOUR) } })), "automation").tone, "ok");
  assert.equal(step(buildSystemStatus(signals({ expiryScan: { expected: true, lastRunAt: ago(50 * HOUR) } })), "automation").label, "Expiry check overdue");
});
test("status: queue — backlog with a live worker is fine, with a dead worker is red, with no worker record is amber", () => {
  assert.equal(step(buildSystemStatus(signals({ queue: { backlog: 12 } })), "queue").tone, "ok");
  assert.equal(step(buildSystemStatus(signals({ queue: { backlog: 12 }, worker: { lastRunAt: ago(HOUR) } })), "queue").tone, "bad");
  assert.equal(step(buildSystemStatus(signals({ queue: { backlog: 12 }, worker: { lastRunAt: null } })), "queue").tone, "warn");
});
test("status: sending — failures are amber, a pattern red, a webhook error red, silence on delivery amber", () => {
  const sending = (over) => step(buildSystemStatus(signals(over)), "sending");
  assert.equal(sending({ messages: { attempted: 9, sent: 0, recentFailures: 1, lastFailedDate: null } }).tone, "warn");
  assert.equal(sending({ messages: { attempted: 9, sent: 0, recentFailures: 4, lastFailedDate: null } }).tone, "bad");
  assert.equal(sending({ delivery: { lastEventAt: null, subscriptionError: "nope" } }).tone, "bad");
  const silent = sending({
    messages: { attempted: 5, sent: 5, recentFailures: 0, lastFailedDate: null },
    delivery: { lastEventAt: null, subscriptionError: null },
  });
  assert.equal(silent.tone, "warn");
  assert.equal(silent.label, "Awaiting delivery updates");
});
test("status: overall is the worst step", () => {
  const s = buildSystemStatus(signals({ automation: { enabled: false, blockedReason: "disabled" }, queue: { backlog: 3 }, worker: { lastRunAt: ago(HOUR) } }));
  assert.equal(s.overall, "bad");
  assert.equal(s.summary, "Something needs your attention");
  assert.equal(buildSystemStatus(signals({ automation: { enabled: false, blockedReason: "disabled" } })).overall, "warn");
});
test("status: the attention list and the stepper agree about what is wrong", () => {
  const s = signals({ credits: { balance: 0, level: "exhausted" }, automation: { enabled: false, blockedReason: "no_credits" } });
  assert.ok(ids(buildAttentionItems(s)).includes("credits-exhausted"));
  assert.equal(step(buildSystemStatus(s), "automation").tone, "bad");
});

// ─── automation summary ─────────────────────────────────────────────────────

const summary = (over = {}) =>
  buildAutomationSummary({
    autoNotificationsEnabled: true,
    blockedReason: null,
    expiryRemindersOn: true,
    expiryReminderDays: 3,
    expiredNoticeOn: true,
    upcomingExpiryCount: 8,
    dailyBrief: { enabled: true, time: "08:00:00" },
    creditBalance: 500,
    timeZone: "Asia/Kolkata",
    now: NOW,
    ...over,
  });

test("automations: lists only what is on, with real values and no invented counts", () => {
  const s = summary();
  assert.deepEqual(s.items.map((i) => i.key), ["expiry", "expired", "receipts", "brief"]);
  const expiry = s.items.find((i) => i.key === "expiry");
  assert.equal(expiry.value, "8 members");
  assert.match(expiry.detail, /next 3 days/);
  assert.equal(s.items.find((i) => i.key === "brief").value, "8:00 AM");
  assert.equal(s.items.find((i) => i.key === "receipts").value, "Automatic");
});
test("automations: singular, zero and unknown counts all read truthfully", () => {
  assert.equal(summary({ upcomingExpiryCount: 1 }).items[0].value, "1 member");
  assert.equal(summary({ upcomingExpiryCount: 0 }).items[0].value, "No one due");
  const unknown = summary({ upcomingExpiryCount: null }).items[0];
  assert.equal(unknown.value, "On");
  assert.match(unknown.detail, /3 days before expiry/);
});
test("automations: nothing configured gives an empty list and no next run", () => {
  const s = summary({ autoNotificationsEnabled: false, dailyBrief: { enabled: false, time: "08:00:00" } });
  assert.deepEqual(s.items, []);
  assert.equal(s.next, null);
});
test("automations: with the master switch off only the owner's own brief remains", () => {
  const s = summary({ autoNotificationsEnabled: false });
  assert.deepEqual(s.items.map((i) => i.key), ["brief"]);
});
test("automations: out of credits pauses member flows and the owner brief, and nothing is 'next'", () => {
  const s = summary({ blockedReason: "no_credits", creditBalance: 0 });
  assert.ok(s.items.every((i) => i.paused));
  assert.equal(s.next, null);
});
test("automations: the next run is the soonest of the expiry scan and the brief", () => {
  // 11:30 IST now. Brief 08:00 IST is tomorrow; the scan is 04:00 IST tomorrow — earlier.
  const both = summary();
  assert.equal(both.next.label, "Expiry reminders");
  assert.match(both.next.whenText, /^Tomorrow, 4:00 AM$/);
  // Brief at 18:00 IST is later today, before tomorrow's scan.
  const evening = summary({ dailyBrief: { enabled: true, time: "18:00:00" } });
  assert.equal(evening.next.label, "Daily brief");
  assert.match(evening.next.whenText, /^Today, 6:00 PM$/);
  // Only the brief enabled.
  const briefOnly = summary({ autoNotificationsEnabled: false });
  assert.equal(briefOnly.next.label, "Daily brief");
  assert.match(briefOnly.next.whenText, /^Tomorrow, 8:00 AM$/);
});
test("automations: local time helpers", () => {
  assert.equal(formatTimeOfDay("08:00:00"), "8:00 AM");
  assert.equal(formatTimeOfDay("00:05:00"), "12:05 AM");
  assert.equal(formatTimeOfDay("12:00:00"), "12:00 PM");
  assert.equal(formatTimeOfDay("21:45:00"), "9:45 PM");
  // 08:00 IST is 02:30 UTC; it is 06:00 UTC now, so the next one is tomorrow's.
  assert.equal(nextLocalTimeInstant(NOW, "Asia/Kolkata", "08:00:00").toISOString(), "2026-10-01T02:30:00.000Z");
  assert.equal(nextLocalTimeInstant(NOW, "Asia/Kolkata", "18:00:00").toISOString(), "2026-09-30T12:30:00.000Z");
  assert.equal(nextLocalTimeInstant(NOW, "Asia/Kolkata", "garbage"), null);
});

// ─── report ─────────────────────────────────────────────────────────────────

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed\n`);
  for (const { name, error } of failures) {
    console.error(`✗ ${name}\n  ${error.message}\n`);
  }
  process.exit(1);
}
console.log(`${passed}/${passed} whatsapp overview tests passed`);
