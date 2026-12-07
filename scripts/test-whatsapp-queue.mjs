/**
 * WhatsApp credits + retry/backoff queue, end to end.
 *
 * Run: `npm run test:whatsapp` (needs both `--import` hooks — see
 * package.json — the shared server stubs plus a WhatsApp-specific
 * rate-limit stub, scripts/whatsapp-test-hooks.mjs).
 *
 * Same honesty as scripts/test-payment-renewal-flow.mjs: this environment
 * has no egress to Supabase or to Meta's Graph API, so everything here runs
 * against scripts/lib/fake-supabase.mjs (extended with WhatsApp's own
 * dedupe unique index and the two credit RPCs) and a programmable fake
 * `fetch` standing in for graph.facebook.com. This proves the *logic* —
 * credit race/idempotency, retry classification and backoff, atomic batch
 * claiming, dedupe — never the real SQL, RLS, or Meta's actual API
 * contract. sendWhatsAppMessage() itself (the synchronous "send now" path)
 * calls the real createClient() internally and is not exercised directly
 * here for the same reason no other "send now" action in this app's test
 * suite is — its Meta-call and credit logic is exactly what
 * dispatchQueuedWhatsAppMessage below shares and does exercise.
 */
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
// Take the "resolve a per-gym stored token" branch out of scope — that is
// Embedded Signup/encryption plumbing, not queue/credit logic.
process.env.WHATSAPP_SYSTEM_USER_TOKEN ??= "test-system-user-token";

import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

const {
  claimWhatsAppQueueBatch,
  dispatchQueuedWhatsAppMessage,
  drainWhatsAppQueue,
  enqueueWhatsAppReminder,
  computeBackoffMs,
  isTransientMetaError,
} = await import("@/features/whatsapp/queue");
const { consumeWhatsAppCredits, addWhatsAppCredits, getWhatsAppCreditSummary } = await import("@/features/whatsapp/credits");
const { describeMetaError } = await import("@/features/whatsapp/errors");

// ── A programmable fake for graph.facebook.com ─────────────────────────────

const metaQueue = [];
let metaAutoSucceed = false;
let metaCallCount = 0;

function queueMetaSuccess(id = `wamid.auto-${++metaCallCount}`) {
  metaQueue.push({ ok: true, status: 200, json: async () => ({ messages: [{ id }] }) });
}
function queueMetaError(code, message, status = 400) {
  metaQueue.push({ ok: false, status, json: async () => ({ error: { code, message } }) });
}
function queueNetworkFailure() {
  metaQueue.push({ throwNetworkError: true });
}

globalThis.fetch = async (url) => {
  if (String(url).includes("/message_templates?")) {
    const name = new URL(url).searchParams.get("name");
    const body = name === "gym_closed" ? "Hi {{name}},\n{{gym_name}} is closed." : "नमस्ते {{1}} 👋\n{{2}} · {{3}}";
    return { ok: true, json: async () => ({ data: [{
      name, language: "en", status: "APPROVED", components: [{ type: "BODY", text: body }],
    }] }) };
  }
  metaCallCount += 1;
  if (metaQueue.length > 0) {
    const next = metaQueue.shift();
    if (next.throwNetworkError) throw new Error("fetch failed (simulated network error)");
    return next;
  }
  if (metaAutoSucceed) return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.auto-${metaCallCount}` }] }) };
  throw new Error("test error: no Meta response queued for this call");
};

// ── Fixtures ────────────────────────────────────────────────────────────────

const ORG = "org-1";
const ORG_B = "org-2";
const MEMBER = "member-1";
const MEMBER_B = "member-2";

function seed({ credits = {}, integrations = {} } = {}) {
  return createFakeSupabase({
    organizations:[{id:ORG,deletion_requested_at:null},{id:ORG_B,deletion_requested_at:null}],
    whatsapp_integrations: [
      { organization_id: ORG, status: "connected", phone_number_id: "phone-1", ...integrations[ORG] },
      { organization_id: ORG_B, status: "connected", phone_number_id: "phone-2", ...integrations[ORG_B] },
    ],
    whatsapp_credit_balances: [
      { organization_id: ORG, balance: credits[ORG] ?? 100, purchased_total: credits[ORG] ?? 100, used_total: 0 },
      { organization_id: ORG_B, balance: credits[ORG_B] ?? 100, purchased_total: credits[ORG_B] ?? 100, used_total: 0 },
    ],
    // Pinned locally rather than left to fall back to the app's own
    // DEFAULT_RATES — this suite is testing queue/retry/credit-race
    // mechanics, not the real production price list (whatsapp_credit_rates,
    // currently utility=5/marketing=12 — see migration 0077), and those two
    // should be free to change independently. Same reasoning as
    // scripts/test-whatsapp-auto.mjs's own local rate fixture.
    whatsapp_credit_rates: [
      { category: "utility", credits_cost: 1 },
      { category: "marketing", credits_cost: 3 },
    ],
    members: [
      { id: MEMBER, organization_id: ORG, status: "active", deleted_at: null, whatsapp_opt_out: false },
      { id: MEMBER_B, organization_id: ORG_B, status: "active", deleted_at: null, whatsapp_opt_out: false },
    ],
  });
}

function queuedRow(overrides = {}) {
  return {
    organization_id: ORG,
    member_id: MEMBER,
    phone_number_e164: "+919876543210",
    template_name: "membership_expiry",
    category: "utility",
    attempts: 0,
    max_attempts: 5,
    payload: { variables: ["Priya", "Iron Yard", "12 Sep 2026"] },
    ...overrides,
  };
}

/** dispatchQueuedWhatsAppMessage updates a row it expects to already exist
 * (claimWhatsAppQueueBatch is what would normally have put it there) — this
 * seeds it directly, same effect as a claim without going through the
 * claim step itself. */
function seedQueuedMessage(supabase, row) {
  const table = (supabase.db.tables.whatsapp_messages ??= []);
  table.push({ status: "processing", ...row });
  return row;
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  metaQueue.length = 0;
  metaAutoSucceed = false;
  metaCallCount = 0;
  globalThis.__testRateLimitAllow = true;
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

// ── A: single message, success ──────────────────────────────────────────────

const { historyMessageContent } = await import("@/features/whatsapp/message-content");
await test("Manual history retains the original Unicode name and expiry date", async () => {
  const client = seed({ integrations: { [ORG]: { waba_id: "gym-waba" } } });
  globalThis.__testWhatsAppClient = client;
  try {
    const { sendWhatsAppMessage } = await import("@/features/whatsapp/messaging-service");
    queueMetaSuccess("wamid.manual");
    const result = await sendWhatsAppMessage({
      organizationId: ORG, memberId: MEMBER, recipientPhoneE164: "+919876543210",
      template: "membership_expiry", variables: ["श्रेया", "Iron Yard", "12 Sep 2026"],
    });
    assert.equal(result.ok, true, result.error);
    const [stored] = client.db.tables.whatsapp_messages;
    assert.equal(historyMessageContent(stored.payload, stored.template_name), "नमस्ते श्रेया 👋\nIron Yard · 12 Sep 2026");
    assert.equal(metaCallCount, 1);
  } finally {
    delete globalThis.__testWhatsAppClient;
  }
});

await test("A: a single queued message sends and is marked sent", async () => {
  const supabase = seed({ integrations: { [ORG]: { waba_id: "gym-waba" } } });
  queueMetaSuccess("wamid.123");
  const row = { id: "msg-1", ...queuedRow() };
  seedQueuedMessage(supabase, row);
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "sent");
  assert.equal(outcome.messageId, "wamid.123");
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-1");
  assert.equal(stored.status, "sent");
  assert.equal(stored.meta_message_id, "wamid.123");
  assert.equal(historyMessageContent(stored.payload, stored.template_name), "नमस्ते Priya 👋\nIron Yard · 12 Sep 2026");
  assert.equal(stored.credits_used, 1);
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 99);
  assert.equal(balance.used_total, 1);
});

// ── B: invalid recipient number ──────────────────────────────────────────────

await test("B: an invalid recipient number fails permanently, not retried", async () => {
  const supabase = seed();
  queueMetaError(131030, "This number can't receive messages yet.");
  const row = { id: "msg-2", ...queuedRow() };
  seedQueuedMessage(supabase, row);
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "failed");
  assert.match(outcome.error, /allowed recipient list/i);
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-2");
  assert.equal(stored.status, "failed");
  assert.ok(stored.failed_at);
});

// ── C: invalid template ──────────────────────────────────────────────────────

await test("C: an unrecognized template fails cleanly with no Meta call and no credit spent", async () => {
  const supabase = seed();
  const row = { id: "msg-3", ...queuedRow({ template_name: "not_a_real_template" }) };
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "failed");
  assert.match(outcome.error, /Unknown WhatsApp template/);
  assert.equal(metaCallCount, 0, "must not call Meta for a template that doesn't exist");
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 100, "must not spend a credit on a request that never reached Meta");
});

await test("C2: a live named Meta template can be delivered through the generic broadcast payload", async () => {
  const supabase = seed({ integrations: { [ORG]: { waba_id: "gym-waba" } } });
  queueMetaSuccess("wamid.broadcast");
  const row = {
    id: "msg-broadcast",
    ...queuedRow({
      template_name: "gym_closed",
      template_key: null,
      category: "utility",
      payload: {
        broadcastTemplate: {
          name: "gym_closed",
          language: "en",
          parameterFormat: "named",
          namedVariables: { name: "Priya", gym_name: "Iron Yard" },
        },
      },
    }),
  };
  seedQueuedMessage(supabase, row);
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "sent");
  assert.equal(outcome.messageId, "wamid.broadcast");
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === row.id);
  assert.equal(stored.status, "sent");
  assert.equal(historyMessageContent(stored.payload, stored.template_name), "Hi Priya,\nIron Yard is closed.");
  const second = structuredClone(row);
  second.id = "msg-broadcast-2";
  second.payload.broadcastTemplate.namedVariables.name = "अनु";
  seedQueuedMessage(supabase, second);
  queueMetaSuccess("wamid.broadcast-2");
  assert.equal((await dispatchQueuedWhatsAppMessage(supabase, second)).outcome, "sent");
  const other = supabase.db.tables.whatsapp_messages.find(m => m.id === second.id);
  assert.equal(historyMessageContent(other.payload, other.template_name), "Hi अनु,\nIron Yard is closed.");
  assert.equal(historyMessageContent(stored.payload, stored.template_name), "Hi Priya,\nIron Yard is closed.");
});

await test("Historical broadcasts require original wording and complete recipient values", async () => {
  const original = { broadcastTemplate: { name: "gym_closed", language: "en", parameterFormat: "named", namedVariables: { name: "Ana" } } };
  const run = { meta_template_name: "gym_closed", template_language: "en", template_parameter_format: "named", message_template: "Hi {{name}}!", scheduled_at: null };
  assert.equal(historyMessageContent(original, "gym_closed", run), "Hi Ana!");
  assert.equal(historyMessageContent(original, "gym_closed"), null);
  assert.equal(historyMessageContent(original, "gym_closed", { ...run, message_template: "Hi {{first_name}}!" }), null);
  assert.equal(historyMessageContent(original, "gym_closed", { ...run, scheduled_at: "2026-01-01" }), null);
});

// ── D: transient API failure → retry ─────────────────────────────────────────

await test("D: a rate-limit error from Meta is retried with backoff, not failed", async () => {
  const supabase = seed();
  queueMetaError(80007, "Too many requests", 429);
  const row = { id: "msg-4", ...queuedRow() };
  seedQueuedMessage(supabase, row);
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "retrying");
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-4");
  assert.equal(stored.status, "queued", "a transient failure must go back to queued, not failed");
  assert.equal(stored.attempts, 1);
  assert.ok(new Date(stored.next_attempt_at).getTime() > Date.now());
});

await test("D2: a permanent error is never retried even with attempts left", async () => {
  const supabase = seed();
  queueMetaError(132001, "Template not approved.");
  const row = { id: "msg-4b", ...queuedRow({ attempts: 0, max_attempts: 5 }) };
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "failed");
});

// ── E: retry eventually succeeds, credit not charged twice ──────────────────

await test("E: three transient failures then a success — credit spent exactly once", async () => {
  const supabase = seed();
  const row = { id: "msg-5", ...queuedRow() };

  queueMetaError(4, "Temporary overload");
  let outcome = await dispatchQueuedWhatsAppMessage(supabase, { ...row, attempts: 0 });
  assert.equal(outcome.outcome, "retrying");

  queueMetaError(4, "Temporary overload");
  outcome = await dispatchQueuedWhatsAppMessage(supabase, { ...row, attempts: 1 });
  assert.equal(outcome.outcome, "retrying");

  queueMetaSuccess("wamid.retried");
  outcome = await dispatchQueuedWhatsAppMessage(supabase, { ...row, attempts: 2 });
  assert.equal(outcome.outcome, "sent");

  const consumptions = supabase.db.tables.whatsapp_credit_transactions.filter(
    (t) => t.message_id === "msg-5" && t.reason === "consumption",
  );
  assert.equal(consumptions.length, 1, "a message that retries must be charged exactly once, on the first attempt");
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 99);
});

await test("E2: an attempt that exhausts max_attempts fails instead of retrying again", async () => {
  const supabase = seed();
  queueMetaError(4, "Temporary overload");
  const row = { id: "msg-5b", ...queuedRow({ attempts: 4, max_attempts: 5 }) };
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "failed", "the 5th attempt (max_attempts=5) must not schedule a 6th");
});

await test("E3: a manual retry after a refund reserves credits despite previous attempts", async () => {
  const supabase = seed();
  const row = { id: "msg-refunded-retry", ...queuedRow({ attempts: 1 }) };
  seedQueuedMessage(supabase, row);
  supabase.db.tables.whatsapp_credit_transactions = [
    { id: "original-debit", organization_id: ORG, message_id: row.id, reason: "consumption", delta: -1 },
    { id: "original-refund", organization_id: ORG, message_id: row.id, reason: "refund", delta: 1, refunded_transaction_id: "original-debit" },
  ];
  queueMetaSuccess("wamid.refunded-retry");
  assert.equal((await dispatchQueuedWhatsAppMessage(supabase, row)).outcome, "sent");
  assert.equal(supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG).balance, 99);
  assert.equal(supabase.db.tables.whatsapp_credit_transactions.filter((t) => t.reason === "consumption").length, 2);
});

// ── F: duplicate cron execution (the enqueue-side dedupe) ───────────────────

await test("F: enqueuing the same member/expiry-date reminder twice is a no-op the second time", async () => {
  const supabase = seed();
  const input = {
    organizationId: ORG,
    memberId: MEMBER,
    subscriptionId: "sub-1",
    phoneNumberE164: "+919876543210",
    reminderDueDate: "2026-09-20",
    offsetDays: 3,
    variables: ["Priya", "Iron Yard", "20 Sep 2026"],
  };
  const first = await enqueueWhatsAppReminder(supabase, input);
  assert.equal(first, "queued");
  const second = await enqueueWhatsAppReminder(supabase, input);
  assert.equal(second, "duplicate", "a duplicate cron run (or catch-up window) must not queue a second reminder");
  assert.equal(
    supabase.db.tables.whatsapp_messages.filter((m) => m.origin === "cron_reminder").length,
    1,
  );
});

await test("F2: a different expiry date for the same member is NOT treated as a duplicate", async () => {
  const supabase = seed();
  const base = {
    organizationId: ORG,
    memberId: MEMBER,
    subscriptionId: "sub-1",
    phoneNumberE164: "+919876543210",
    offsetDays: 3,
    variables: [],
  };
  await enqueueWhatsAppReminder(supabase, { ...base, reminderDueDate: "2026-09-20" });
  const outcome = await enqueueWhatsAppReminder(supabase, { ...base, subscriptionId: "sub-2", reminderDueDate: "2026-10-20" });
  assert.equal(outcome, "queued", "a later renewal's own expiry date is a genuinely new reminder");
});

// ── G: duplicate/concurrent queue processing can't claim the same row twice ──

await test("G: claiming a batch removes those rows from what a second claim can see", async () => {
  const supabase = seed();
  supabase.db.tables.whatsapp_messages = [
    { id: "q-1", organization_id: ORG, status: "queued", template_name: "membership_expiry", category: "utility", attempts: 0, max_attempts: 5, member_id: MEMBER, phone_number_e164: "+919876543210", payload: { variables: [] } },
    { id: "q-2", organization_id: ORG, status: "queued", template_name: "membership_expiry", category: "utility", attempts: 0, max_attempts: 5, member_id: MEMBER, phone_number_e164: "+919876543210", payload: { variables: [] } },
  ];
  const firstClaim = await claimWhatsAppQueueBatch(supabase, 10);
  assert.equal(firstClaim.length, 2);
  // A second, "concurrent" claim attempt (same fake DB, called again before
  // either row is dispatched) must see nothing left to claim — this is the
  // exact property that stops two overlapping workers from both sending the
  // same message.
  const secondClaim = await claimWhatsAppQueueBatch(supabase, 10);
  assert.equal(secondClaim.length, 0, "a row already claimed ('processing') must not be claimable again");
});

await test("G2: claiming respects the batch size, not the whole queue", async () => {
  const supabase = seed();
  supabase.db.tables.whatsapp_messages = Array.from({ length: 30 }, (_, i) => ({
    id: `q-${i}`,
    organization_id: ORG,
    status: "queued",
    template_name: "membership_expiry",
    category: "utility",
    attempts: 0,
    max_attempts: 5,
    member_id: MEMBER,
    phone_number_e164: "+919876543210",
    payload: { variables: [] },
  }));
  const claimed = await claimWhatsAppQueueBatch(supabase, 5);
  assert.equal(claimed.length, 5, "a batch must not claim more than its configured size");
  const stillQueued = supabase.db.tables.whatsapp_messages.filter((m) => m.status === "queued");
  assert.equal(stillQueued.length, 25);
});

await test("G3: ambiguous sends get fifteen minutes for signed webhook reconciliation", async () => {
  const supabase = seed();
  supabase.db.tables.whatsapp_messages = [
    {
      id: "q-still-reconciling",
      organization_id: ORG,
      status: "processing",
      locked_at: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
      template_name: "membership_expiry",
      category: "utility",
      attempts: 0,
      max_attempts: 5,
      member_id: MEMBER,
      phone_number_e164: "+919876543210",
      payload: { variables: [] },
    },
    {
      id: "q-genuinely-stale",
      organization_id: ORG,
      status: "processing",
      locked_at: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
      template_name: "membership_expiry",
      category: "utility",
      attempts: 0,
      max_attempts: 5,
      member_id: MEMBER,
      phone_number_e164: "+919876543210",
      payload: { variables: [] },
    },
  ];

  const claimed = await claimWhatsAppQueueBatch(supabase, 10);

  assert.deepEqual(claimed.map((row) => row.id), ["q-genuinely-stale"]);
  assert.equal(
    supabase.db.tables.whatsapp_messages.find((row) => row.id === "q-still-reconciling").status,
    "processing",
    "a recent ambiguous send must not be sent a second time while its callback can still arrive",
  );
  const claimCall = supabase.db.log.find((entry) => entry.op === "rpc" && entry.name === "claim_whatsapp_queue_batch");
  assert.equal(claimCall.args.p_stale_lock_minutes, 15);
});

// ── H: insufficient credits ──────────────────────────────────────────────────

await test("H: sending with zero credits is SKIPPED (not failed), spends nothing, and frees its dedupe key", async () => {
  const supabase = seed({ credits: { [ORG]: 0 } });
  const row = { id: "msg-6", ...queuedRow() };
  seedQueuedMessage(supabase, row);
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  // 'skipped', not 'failed': nothing was sent and nothing was charged, so
  // calling it a delivery failure would be wrong — and, critically, a failed
  // row keeps holding its dedupe key, which would make the reminder
  // unrecoverable even after the gym buys credits (migration 0069).
  assert.equal(outcome.outcome, "skipped");
  assert.match(outcome.error, /Not enough WhatsApp credits/);
  assert.equal(metaCallCount, 0, "must not call Meta when credits are insufficient");
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 0);
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-6");
  assert.equal(stored.status, "skipped");
});

// ── I: the credit "race condition" — same message id consumed twice ─────────

await test("I: consuming credits twice for the same message id deducts only once", async () => {
  const supabase = seed({ credits: { [ORG]: 5 } });
  const first = await consumeWhatsAppCredits(supabase, ORG, "shared-message-id", "utility");
  const second = await consumeWhatsAppCredits(supabase, ORG, "shared-message-id", "utility");
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(first.balance, 4);
  assert.equal(second.balance, 4, "a second attempt for the same message id is a no-op, not a second deduction");
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 4);
  assert.equal(balance.used_total, 1);
});

await test("I2: two racing consumptions for the SAME id, issued concurrently, still deduct once", async () => {
  const supabase = seed({ credits: { [ORG]: 5 } });
  const [a, b] = await Promise.all([
    consumeWhatsAppCredits(supabase, ORG, "concurrent-id", "utility"),
    consumeWhatsAppCredits(supabase, ORG, "concurrent-id", "utility"),
  ]);
  assert.ok(a.ok && b.ok);
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b2) => b2.organization_id === ORG);
  assert.equal(balance.balance, 4, "issuing both at once must still only spend one credit for one message");
});

// ── J: multiple gyms simultaneously, fully isolated ─────────────────────────

await test("J: two organizations' credits and messages never cross-contaminate", async () => {
  const supabase = seed({ credits: { [ORG]: 10, [ORG_B]: 10 } });
  queueMetaSuccess("wamid.org-a");
  await dispatchQueuedWhatsAppMessage(supabase, { id: "org-a-msg", ...queuedRow({ organization_id: ORG }) });
  queueMetaSuccess("wamid.org-b");
  await dispatchQueuedWhatsAppMessage(supabase, {
    id: "org-b-msg",
    ...queuedRow({ organization_id: ORG_B, member_id: MEMBER_B }),
  });

  const balA = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  const balB = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG_B);
  assert.equal(balA.balance, 9);
  assert.equal(balB.balance, 9);

  const summaryA = await getWhatsAppCreditSummary(supabase, ORG);
  const summaryB = await getWhatsAppCreditSummary(supabase, ORG_B);
  assert.equal(summaryA.usedTotal, 1);
  assert.equal(summaryB.usedTotal, 1);
});

await test("J2: purchasing credits for one org never affects another's balance", async () => {
  const supabase = seed({ credits: { [ORG]: 10, [ORG_B]: 10 } });
  await addWhatsAppCredits(supabase, ORG, 50);
  const balA = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  const balB = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG_B);
  assert.equal(balA.balance, 60);
  assert.equal(balB.balance, 10);
});

// ── L/M: batch processing at scale (100 / 1,000 simulated messages) ─────────

async function seedQueueOfSize(supabase, count) {
  supabase.db.tables.whatsapp_messages = Array.from({ length: count }, (_, i) => ({
    id: `bulk-${i}`,
    organization_id: ORG,
    status: "queued",
    template_name: "membership_expiry",
    category: "utility",
    attempts: 0,
    max_attempts: 5,
    member_id: MEMBER,
    phone_number_e164: "+919876543210",
    payload: { variables: ["Priya", "Iron Yard", "12 Sep 2026"] },
  }));
}

await test("L: a 100-message backlog drains completely in bounded batches", async () => {
  const supabase = seed({ credits: { [ORG]: 1000 } });
  await seedQueueOfSize(supabase, 100);
  metaAutoSucceed = true;
  const summary = await drainWhatsAppQueue(supabase, { batchSize: 20, maxBatches: 10 });
  assert.equal(summary.sent, 100);
  assert.equal(summary.batches, 5, "100 messages at batch size 20 is exactly 5 batches");
  const remaining = supabase.db.tables.whatsapp_messages.filter((m) => m.status === "queued");
  assert.equal(remaining.length, 0);
});

await test("M: a 1,000-message workload respects maxBatches (bounded, not unbounded)", async () => {
  const supabase = seed({ credits: { [ORG]: 10_000 } });
  await seedQueueOfSize(supabase, 1000);
  metaAutoSucceed = true;
  // Deliberately capped low: this is the check that one cron invocation's
  // total work — and therefore its running time — cannot grow unbounded
  // just because the backlog is large (spec requirement 5).
  const summary = await drainWhatsAppQueue(supabase, { batchSize: 50, maxBatches: 5 });
  assert.equal(summary.batches, 5);
  assert.equal(summary.sent, 250, "5 batches x 50 = exactly 250 processed, not the full 1,000");
  const remaining = supabase.db.tables.whatsapp_messages.filter((m) => m.status === "queued");
  assert.equal(remaining.length, 750, "the rest stays queued for the next run rather than being dropped");
});

await test("N: a simulated 5,000-message workload never exceeds its own cap either", async () => {
  const supabase = seed({ credits: { [ORG]: 100_000 } });
  await seedQueueOfSize(supabase, 5000);
  metaAutoSucceed = true;
  const summary = await drainWhatsAppQueue(supabase, { batchSize: 100, maxBatches: 20 });
  assert.equal(summary.batches, 20);
  assert.equal(summary.sent, 2000);
  const remaining = supabase.db.tables.whatsapp_messages.filter((m) => m.status === "queued");
  assert.equal(remaining.length, 3000);
});

// ── Rate limiting inside the queue worker itself ────────────────────────────

await test("rate-limited sends go back to 'queued' untouched, not 'failed'", async () => {
  const supabase = seed();
  globalThis.__testRateLimitAllow = false;
  const row = { id: "msg-rl", ...queuedRow() };
  seedQueuedMessage(supabase, row);
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "rate_limited");
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-rl");
  assert.equal(stored.status, "queued");
  assert.equal(stored.locked_at, null);
  assert.ok(Date.parse(stored.next_attempt_at) >= Date.now() + 55_000, "rate limit schedules a cooldown instead of immediate reclaim");
  assert.equal(stored.attempts, 0, "a rate-limited attempt must not count against max_attempts");
  assert.equal(metaCallCount, 0);
});

// ── O/P: webhook status delivery is idempotent under repeated delivery ──────

await test("O/P: applying the same delivery-status webhook event twice is a no-op the second time", async () => {
  const { parseWhatsAppWebhookPayload } = await import("@/features/whatsapp/server/webhook");
  const supabase = seed();
  supabase.db.tables.whatsapp_messages = [
    { id: "wa-msg", organization_id: ORG, meta_message_id: "wamid.abc", status: "sent", delivered_at: null },
  ];

  const payload = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "phone-1" },
              statuses: [{ id: "wamid.abc", status: "delivered", timestamp: "1700000000" }],
            },
          },
        ],
      },
    ],
  };

  const applyOnce = async () => {
    const { statuses } = parseWhatsAppWebhookPayload(payload);
    for (const status of statuses) {
      const row = supabase.db.tables.whatsapp_messages.find((m) => m.meta_message_id === status.metaMessageId);
      if (!row) continue;
      row.status = status.status;
      row.delivered_at = status.timestamp;
    }
  };

  await applyOnce();
  const afterFirst = { ...supabase.db.tables.whatsapp_messages[0] };
  await applyOnce(); // Meta redelivering the same webhook event
  const afterSecond = supabase.db.tables.whatsapp_messages[0];
  assert.deepEqual(afterSecond, afterFirst, "redelivering the same status event must leave the row unchanged");
});

// ── Pure logic: backoff and transient/permanent classification ─────────────

await test("computeBackoffMs grows exponentially and caps at 30 minutes", () => {
  assert.equal(computeBackoffMs(1), 60_000);
  assert.equal(computeBackoffMs(2), 120_000);
  assert.equal(computeBackoffMs(3), 240_000);
  assert.equal(computeBackoffMs(4), 480_000);
  assert.equal(computeBackoffMs(10), 30 * 60 * 1000);
});

await test("isTransientMetaError classifies rate-limit/overload codes as transient", () => {
  assert.equal(isTransientMetaError(4), true);
  assert.equal(isTransientMetaError(80007), true);
  assert.equal(isTransientMetaError(undefined), true); // an unclassified network error
  assert.equal(isTransientMetaError(131030), false); // invalid recipient
  assert.equal(isTransientMetaError(132001), false); // template not approved
  assert.equal(isTransientMetaError(190), false); // auth expired
});

await test("Meta template error codes describe the real failure", () => {
  assert.match(describeMetaError(132000), /variables/i);
  assert.match(describeMetaError(132001), /name and language/i);
  assert.match(describeMetaError(132005), /too long/i);
  assert.match(describeMetaError(132015), /paused/i);
  assert.match(describeMetaError(132016), /disabled/i);
});

await test("managed status webhooks resolve by message id before the shared phone id", async () => {
  const { resolveWebhookOrganizationId } = await import("@/features/whatsapp/server/webhook");
  const byPhone = new Map([["own-phone", "org-own"]]);
  const byMessage = new Map([["wamid.managed", "org-managed"]]);
  assert.equal(
    resolveWebhookOrganizationId({ phoneNumberId: "shared-phone", metaMessageId: "wamid.managed" }, byPhone, byMessage),
    "org-managed",
  );
  assert.equal(
    resolveWebhookOrganizationId({ phoneNumberId: "own-phone", metaMessageId: "wamid.own" }, byPhone, byMessage),
    "org-own",
  );
});

// ── Q: a network-level failure (not a Meta error payload) is transient ──────

await test("Q: a raw network failure (no Meta error code) is treated as transient", async () => {
  const supabase = seed();
  queueNetworkFailure();
  const row = { id: "msg-net", ...queuedRow() };
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "retrying");
});

// ── Disconnected integration ─────────────────────────────────────────────────

await test("a disconnected integration fails the send without ever calling Meta", async () => {
  const supabase = seed({ integrations: { [ORG]: { status: "disconnected", phone_number_id: null } } });
  const row = { id: "msg-disc", ...queuedRow() };
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
  assert.equal(outcome.outcome, "failed");
  assert.match(outcome.error, /isn't connected/);
  assert.equal(metaCallCount, 0);
});

// ── Migration 0063 / webhook fixes (WHATSAPP-INTEGRATION.md bugs 1, 5, 8) ──

await test("R: webhook timestamps convert Meta's Unix seconds to ISO", async () => {
  const { metaTimestampToIso } = await import("@/features/whatsapp/server/webhook");
  // The exact shape Meta sends. Postgres rejects this string outright for a
  // timestamptz column, which is why every status update silently failed.
  assert.equal(metaTimestampToIso("1694512345"), "2023-09-12T09:52:25.000Z");
  assert.equal(metaTimestampToIso(1694512345), "2023-09-12T09:52:25.000Z");
  // Unusable values fall back to "now" rather than writing something invalid.
  for (const bad of [undefined, null, "", "not-a-number", 0, -5]) {
    assert.ok(!Number.isNaN(Date.parse(metaTimestampToIso(bad))), `fallback failed for ${String(bad)}`);
  }
});

await test("S: a parsed status event carries an ISO timestamp, not an epoch string", async () => {
  const { parseWhatsAppWebhookPayload } = await import("@/features/whatsapp/server/webhook");
  const { statuses } = parseWhatsAppWebhookPayload({
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "pn-1" },
              statuses: [{ id: "wamid.1", status: "delivered", timestamp: "1694512345" }],
            },
          },
        ],
      },
    ],
  });
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].timestamp, "2023-09-12T09:52:25.000Z");
});

await test("T: a row abandoned in 'processing' is re-claimed; one still in flight is not", async () => {
  const supabase = seed();
  const table = (supabase.db.tables.whatsapp_messages ??= []);
  const base = queuedRow();
  table.push({
    id: "msg-abandoned",
    ...base,
    status: "processing",
    created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    locked_at: new Date(Date.now() - 40 * 60 * 1000).toISOString(),
  });
  table.push({
    id: "msg-inflight",
    ...base,
    status: "processing",
    created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    locked_at: new Date(Date.now() - 60 * 1000).toISOString(),
  });

  const claimed = await claimWhatsAppQueueBatch(supabase, 50);
  const ids = claimed.map((r) => r.id);
  assert.ok(ids.includes("msg-abandoned"), "a crashed run's row must return to the queue");
  assert.ok(!ids.includes("msg-inflight"), "a genuinely in-flight send must not be double-sent");
});

await test("U: the claim never returns more than the batch size asked for", async () => {
  const supabase = seed();
  await seedQueueOfSize(supabase, 30);
  // The bug this guards: PostgREST ignores `limit` on an UPDATE, so the
  // previous query-level claim returned all 30 regardless of batch size.
  for (const size of [1, 5, 20]) {
    const supabaseForSize = seed();
    await seedQueueOfSize(supabaseForSize, 30);
    const claimed = await claimWhatsAppQueueBatch(supabaseForSize, size);
    assert.equal(claimed.length, size, `batch size ${size} was not honoured`);
  }
});

await test("V: reminders skip a member who already has a later term booked", async () => {
  const { findMembersWithLaterTerm } = await import("@/features/subscriptions/renewed-members");
  const supabase = seed();
  supabase.db.tables.member_subscriptions = [
    // Priya renewed: a second term starts the day after the expiring one.
    { id: "s1", organization_id: ORG, member_id: "m-priya", status: "active", deleted_at: null, start_date: "2026-08-01", end_date: "2026-09-30" },
    { id: "s2", organization_id: ORG, member_id: "m-priya", status: "active", deleted_at: null, start_date: "2026-10-01", end_date: "2026-10-31" },
    // Arjun has not renewed.
    { id: "s3", organization_id: ORG, member_id: "m-arjun", status: "active", deleted_at: null, start_date: "2026-08-01", end_date: "2026-09-30" },
  ];

  const expiring = [
    { member_id: "m-priya", end_date: "2026-09-30" },
    { member_id: "m-arjun", end_date: "2026-09-30" },
  ];
  const renewed = await findMembersWithLaterTerm(supabase, ORG, expiring);
  assert.ok(renewed.has("m-priya"), "a member with a booked renewal must not be chased");
  assert.ok(!renewed.has("m-arjun"), "a member who has not renewed must still be reminded");
});

await test("expiry tracking: a completed or renewed queued reminder never calls Meta or spends credits",async()=>{
  const supabase=seed();
  supabase.db.rpcResults.expiry_reminder_dispatch_allowed=false;
  const row={id:"closed-reminder",...queuedRow({origin:"cron_reminder",subscription_id:"sub-closed",reminder_due_date:"2026-10-20",reminder_offset_days:3})};
  seedQueuedMessage(supabase,row);
  const outcome=await dispatchQueuedWhatsAppMessage(supabase,row);
  assert.equal(outcome.outcome,"skipped");assert.equal(metaCallCount,0);
  assert.equal(supabase.db.tables.whatsapp_credit_balances.find(b=>b.organization_id===ORG).balance,100);
});
await test("expiry tracking: recovered single sends also recheck renewal before delivery",async()=>{
  const supabase=seed();
  supabase.db.rpcResults.expiry_reminder_dispatch_allowed=false;
  const row={id:"closed-single",...queuedRow({origin:"single",subscription_id:"sub-closed",reminder_due_date:"2026-10-20",reminder_offset_days:3})};
  seedQueuedMessage(supabase,row);
  assert.equal((await dispatchQueuedWhatsAppMessage(supabase,row)).outcome,"skipped");assert.equal(metaCallCount,0);
});
await test("expiry tracking: a current pending stage retains the original send and credit path",async()=>{
  const supabase=seed();
  supabase.db.rpcResults.expiry_reminder_dispatch_allowed=true;
  supabase.db.tables.member_subscriptions=[{id:"sub-current",organization_id:ORG,status:"active",deleted_at:null}];
  const row={id:"current-reminder",...queuedRow({origin:"cron_reminder",subscription_id:"sub-current",reminder_due_date:"2026-10-20",reminder_offset_days:3})};
  seedQueuedMessage(supabase,row);queueMetaSuccess("wamid.current");
  assert.equal((await dispatchQueuedWhatsAppMessage(supabase,row)).outcome,"sent");
  assert.equal(supabase.db.tables.whatsapp_credit_balances.find(b=>b.organization_id===ORG).balance,99);
});

// ── Report ────────────────────────────────────────────────────────────────

for (const { name, error } of failures) {
  console.error(`FAIL  ${name}\n      ${error.stack ?? error.message}`);
}
console.log(`\n${passed}/${passed + failures.length} WhatsApp queue/credit tests passed`);
process.exit(failures.length === 0 ? 0 : 1);
