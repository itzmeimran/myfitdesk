/**
 * Automated WhatsApp: the expiry-reminder ladder, renewal resetting it, and
 * automatic payment receipts.
 *
 * Run: `npm run test:whatsapp-auto` (same two `--import` hooks as
 * test:whatsapp — the shared server stubs plus the rate-limit stub).
 *
 * Same honesty as every other suite here: this environment has no egress to
 * Supabase or to Meta, so everything runs against scripts/lib/fake-supabase.mjs
 * (which enforces the two unique indexes migration 0069 adds, returned as real
 * 23505 errors) and a programmable fake `fetch`. This proves the *logic* —
 * which messages are created, which are suppressed, what is charged, what is
 * idempotent — never the SQL, the RLS policies or Meta's own API contract.
 */
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
process.env.WHATSAPP_SYSTEM_USER_TOKEN ??= "test-system-user-token";

import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

const {
  enqueueExpiryRemindersForOrganization,
  enqueueExpiredRemindersForOrganization,
  reminderOffsets,
  resolveReminderBudget,
} = await import("@/features/whatsapp/expiry-reminders");
const { resolveAutoNotificationState, sendAutoPaymentReceipt } = await import("@/features/whatsapp/auto-notifications");
const { drainWhatsAppQueue } = await import("@/features/whatsapp/queue");
const { RECENTLY_EXPIRED_DAYS } = await import("@/core/membership/status");

// ── A programmable fake for graph.facebook.com ─────────────────────────────

const metaQueue = [];
let metaAutoSucceed = false;
let metaCallCount = 0;
let lastMetaRequestBody = null;

function queueMetaError(code, message, status = 400) {
  metaQueue.push({ ok: false, status, json: async () => ({ error: { code, message } }) });
}

globalThis.fetch = async (_url, init) => {
  metaCallCount += 1;
  if (typeof init?.body === "string") lastMetaRequestBody = JSON.parse(init.body);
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
const TZ = "Asia/Kolkata";

/** "Today" in the gym's own timezone, so expected due dates are computed the
 * same way the code under test computes them rather than from a UTC clock. */
function todayInTz(timeZone = TZ) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );
}
function plusDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const TODAY = todayInTz();
const ORG_ROW = { id: ORG, name: "Iron Yard", default_timezone: TZ };

function seed({
  credits = 100,
  autoNotifications = true,
  // undefined leaves the column out entirely — a gym on the pre-receipt-switch
  // schema — which must behave as "receipts on".
  receiptEnabled = undefined,
  status = "connected",
  subscriptions = [],
  members = [],
  payments = [],
  messages = [],
} = {}) {
  return createFakeSupabase({
    organizations: [{ ...ORG_ROW, deletion_requested_at: null }, { id: ORG_B, deletion_requested_at: null }],
    whatsapp_integrations: [
      {
        organization_id: ORG,
        status,
        phone_number_id: "phone-1",
        auto_notifications_enabled: autoNotifications,
        ...(receiptEnabled === undefined ? {} : { receipt_enabled: receiptEnabled }),
        expiry_reminder_enabled: true,
        expiry_reminder_days: 3,
      },
      {
        organization_id: ORG_B,
        status: "connected",
        phone_number_id: "phone-2",
        auto_notifications_enabled: true,
        expiry_reminder_enabled: true,
        expiry_reminder_days: 3,
      },
    ],
    whatsapp_credit_balances: [
      { organization_id: ORG, balance: credits, purchased_total: credits, used_total: 0 },
      { organization_id: ORG_B, balance: 100, purchased_total: 100, used_total: 0 },
    ],
    whatsapp_credit_rates: [
      { category: "utility", credits_cost: 1 },
      { category: "marketing", credits_cost: 3 },
    ],
    whatsapp_messages: messages,
    member_subscriptions: subscriptions,
    members: members.map((row) => ({ status: "active", ...row })),
    payments,
  });
}

/** One member + one active term ending `daysOut` days from today. */
function member(id, { daysOut = null, phone = "+919876543210", deleted = null, group = "grp-main", org = ORG } = {}) {
  const rows = {
    member: { id, organization_id: org, first_name: `M${id}`, last_name: null, phone_e164: phone, deleted_at: deleted },
    sub: null,
  };
  if (daysOut !== null) {
    rows.sub = {
      id: `sub-${id}`,
      organization_id: org,
      member_id: id,
      group_id: group,
      status: "active",
      deleted_at: null,
      start_date: plusDays(TODAY, -30),
      end_date: plusDays(TODAY, daysOut),
      plan_name_snapshot: "Monthly",
    };
  }
  return rows;
}

function build(specs, opts = {}) {
  const members = [];
  const subscriptions = [];
  for (const s of specs) {
    const r = member(s.id, s);
    members.push(r.member);
    if (r.sub) subscriptions.push(r.sub);
    for (const extra of s.extraTerms ?? []) subscriptions.push(extra);
  }
  return seed({ ...opts, members, subscriptions });
}

const remindersFor = (supabase) =>
  (supabase.db.tables.whatsapp_messages ?? []).filter((m) => m.origin === "cron_reminder");

let passed = 0;
const failures = [];
async function test(name, fn) {
  metaQueue.length = 0;
  metaAutoSucceed = false;
  metaCallCount = 0;
  lastMetaRequestBody = null;
  globalThis.__testRateLimitAllow = true;
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

// ════════════════════════════════════════════════════════════════════════════
// 1. The ladder
// ════════════════════════════════════════════════════════════════════════════

await test("L1: the ladder is 3, 2, 1 — furthest out first, stopping the day before expiry", () => {
  assert.deepEqual(reminderOffsets(3), [3, 2, 1]);
  assert.deepEqual(reminderOffsets(1), [1]);
  assert.deepEqual(reminderOffsets(5), [5, 4, 3, 2, 1]);
  assert.ok(!reminderOffsets(3).includes(0), "the expiry day belongs to the 'expired today' template, not this ladder");
});

await test("L2: a membership 3 days out is reminded, with the right offset and due date", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 1);
  const [msg] = remindersFor(supabase);
  assert.equal(msg.reminder_offset_days, 3);
  assert.equal(msg.reminder_due_date, plusDays(TODAY, 3));
  assert.equal(msg.subscription_id, "sub-m1");
  assert.equal(msg.status, "queued");
});

await test("L3: across four consecutive days (through the expiry day) the same membership gets exactly three ladder messages", async () => {
  // The expiry date is FIXED; what moves is the calendar. That is the shape
  // that matters — all three rungs share one reminder_due_date, so only the
  // offset distinguishes them, which is precisely what migration 0069 added
  // to the dedupe key.
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  const expiry = plusDays(TODAY, 3);

  for (const today of [TODAY, plusDays(TODAY, 1), plusDays(TODAY, 2), plusDays(TODAY, 3)]) {
    await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3, today);
  }

  const sent = remindersFor(supabase);
  assert.equal(sent.length, 3, "one message per rung — the expiry day itself is not a ladder rung");
  assert.deepEqual(sent.map((m) => m.reminder_offset_days).sort(), [1, 2, 3]);
  assert.ok(sent.every((m) => m.reminder_due_date === expiry), "every rung is about the same expiry date");
});

await test("L3b: re-running each day of the ladder never re-sends a rung already sent", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  // Two runs per day — a duplicate cron, or a retry after a timeout.
  for (const today of [
    TODAY, TODAY,
    plusDays(TODAY, 1), plusDays(TODAY, 1),
    plusDays(TODAY, 2), plusDays(TODAY, 2),
    plusDays(TODAY, 3), plusDays(TODAY, 3),
  ]) {
    await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3, today);
  }
  assert.equal(remindersFor(supabase).length, 3, "eight runs, three messages");
});

await test("L3c: a run after the expiry day adds nothing to a completed ladder", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  for (const today of [TODAY, plusDays(TODAY, 1), plusDays(TODAY, 2), plusDays(TODAY, 3)]) {
    await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3, today);
  }
  const afterExpiry = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3, plusDays(TODAY, 4));
  assert.equal(afterExpiry.queued, 0);
  assert.equal(remindersFor(supabase).length, 3);
});

await test("L3d: a missed day is NOT replayed — the next rung covers it, one message per day", async () => {
  // The cron does not run on day -3 (a deploy, an outage). Day -2 must send
  // exactly one message, not two.
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3, plusDays(TODAY, 1));
  assert.equal(summary.queued, 1);
  assert.equal(remindersFor(supabase)[0].reminder_offset_days, 2, "picks up at the current rung, never backfills");
});

await test("L4: a membership expiring today gets nothing from this ladder (the expired-today template owns that day); already-expired gets nothing either", async () => {
  const today = build([{ id: "m1", daysOut: 0 }]);
  const summary = await enqueueExpiryRemindersForOrganization(today, ORG_ROW, 3);
  assert.equal(summary.queued, 0, "the expiry day is not a ladder rung any more");
  assert.equal(remindersFor(today).length, 0);

  // Already-lapsed memberships are never this ladder's job — that is
  // enqueueExpiredRemindersForOrganization's (offset is always negative,
  // see section 9 below).
  const past = build([{ id: "m2", daysOut: -5 }]);
  assert.equal((await enqueueExpiryRemindersForOrganization(past, ORG_ROW, 3)).queued, 0);
  assert.equal(remindersFor(past).length, 0, "no reminder from this ladder after expiry, ever");
});

await test("L5: a membership outside the window (4+ days out) is not reminded yet", async () => {
  const supabase = build([{ id: "m1", daysOut: 4 }]);
  assert.equal((await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3)).queued, 0);
});

// ════════════════════════════════════════════════════════════════════════════
// 2. Renewal resets the lifecycle
// ════════════════════════════════════════════════════════════════════════════

await test("R1: renewing stops the remaining rungs immediately", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(remindersFor(supabase).length, 1, "day -3 went out before the renewal");

  // The member renews: a new term chains on from the day after the old one.
  const old = supabase.db.tables.member_subscriptions.find((s) => s.id === "sub-m1");
  supabase.db.tables.member_subscriptions.push({
    id: "sub-m1-renewal",
    organization_id: ORG,
    member_id: "m1",
    group_id: "grp-main",
    status: "active",
    deleted_at: null,
    start_date: plusDays(old.end_date, 1),
    end_date: plusDays(old.end_date, 31),
    plan_name_snapshot: "Monthly",
  });

  // Days -2 and -1 both come round; neither may produce anything. The old
  // expiry date is unchanged — only the calendar moves, which is exactly the
  // "stale expiry date must not keep firing" case.
  for (const today of [plusDays(TODAY, 1), plusDays(TODAY, 2)]) {
    const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3, today);
    assert.equal(summary.queued, 0);
    assert.equal(summary.skippedRenewed, 1);
  }
  void old;
  assert.equal(remindersFor(supabase).length, 1, "the cycle stopped at the one message already sent");
});

await test("R2: the renewed term earns its own fresh ladder when its own expiry comes round", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  const renewal = {
    id: "sub-m1-renewal",
    organization_id: ORG,
    member_id: "m1",
    group_id: "grp-main",
    status: "active",
    deleted_at: null,
    start_date: plusDays(TODAY, 4),
    end_date: plusDays(TODAY, 34),
    plan_name_snapshot: "Monthly",
  };
  supabase.db.tables.member_subscriptions.push(renewal);
  await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(remindersFor(supabase).length, 0, "the superseded term is never chased");

  // A month on: the old term is gone and the renewal is itself 3 days out.
  supabase.db.tables.member_subscriptions = [{ ...renewal, end_date: plusDays(TODAY, 3), start_date: plusDays(TODAY, -27) }];
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 1);
  assert.equal(remindersFor(supabase)[0].subscription_id, "sub-m1-renewal");
});

await test("R3: a later term in a DIFFERENT plan group is not a renewal (0067 concurrent enrolments)", async () => {
  const supabase = build([
    {
      id: "m1",
      daysOut: 3,
      group: "grp-main",
      extraTerms: [
        {
          id: "sub-zumba",
          organization_id: ORG,
          member_id: "m1",
          group_id: "grp-zumba",
          status: "active",
          deleted_at: null,
          start_date: plusDays(TODAY, 10),
          end_date: plusDays(TODAY, 40),
          plan_name_snapshot: "Zumba",
        },
      ],
    },
  ]);
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 1, "a Zumba booking must not suppress the Main Gym expiry reminder");
  assert.equal(summary.skippedRenewed, 0);
});

await test("R4: two concurrent terms in different groups expiring the same day get one message each", async () => {
  const supabase = build([
    {
      id: "m1",
      daysOut: 3,
      group: "grp-main",
      extraTerms: [
        {
          id: "sub-zumba",
          organization_id: ORG,
          member_id: "m1",
          group_id: "grp-zumba",
          status: "active",
          deleted_at: null,
          start_date: plusDays(TODAY, -30),
          end_date: plusDays(TODAY, 3),
          plan_name_snapshot: "Zumba",
        },
      ],
    },
  ]);
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  // Keyed on subscription_id, not member_id — pre-0069 these collided and
  // only one of the two memberships was ever mentioned.
  assert.equal(summary.queued, 2);
  assert.deepEqual(remindersFor(supabase).map((m) => m.subscription_id).sort(), ["sub-m1", "sub-zumba"]);
});

// ════════════════════════════════════════════════════════════════════════════
// 3. Idempotency
// ════════════════════════════════════════════════════════════════════════════

await test("I1: running the cron twice on the same day produces exactly one message", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  const first = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  const second = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(first.queued, 1);
  assert.equal(second.queued, 0);
  assert.equal(second.duplicate, 1);
  assert.equal(remindersFor(supabase).length, 1);
});

await test("I2: five overlapping runs still produce exactly one message", async () => {
  const supabase = build([{ id: "m1", daysOut: 2 }]);
  const runs = await Promise.all(
    Array.from({ length: 5 }, () => enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3)),
  );
  assert.equal(
    runs.reduce((n, r) => n + r.queued, 0),
    1,
    "the unique index, not a read-then-write check, is what decides this",
  );
  assert.equal(remindersFor(supabase).length, 1);
});

await test("I3: a reminder skipped for want of credits can be re-created once credits exist", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  const rpc = supabase.rpc.bind(supabase);
  supabase.rpc = (name, args) => name === "expiry_reminder_dispatch_allowed"
    ? Promise.resolve({ data: true, error: null }) : rpc(name, args);
  await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  const msg = remindersFor(supabase)[0];

  // The drain finds no credits and marks it skipped rather than failed.
  supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG).balance = 0;
  msg.status = "queued";
  await drainWhatsAppQueue(supabase, { batchSize: 10, maxBatches: 2 });
  assert.equal(remindersFor(supabase)[0].status, "skipped");
  assert.equal(metaCallCount, 0, "nothing reached Meta");

  // Credits arrive; the same rung must become available again.
  supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG).balance = 50;
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 1, "a 'skipped' row must not permanently block its own reminder");
});

// ════════════════════════════════════════════════════════════════════════════
// 4. Eligibility and credits
// ════════════════════════════════════════════════════════════════════════════

await test("E1: zero credits means no member work and no rows at all", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }], { credits: 0 });
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 0);
  assert.equal(remindersFor(supabase).length, 0);
  assert.equal(metaCallCount, 0);
});

await test("E2: the run is capped at what the balance can pay for", async () => {
  const specs = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, daysOut: 3 }));
  const supabase = build(specs, { credits: 3 });
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 3, "exactly as many as the balance covers");
  assert.equal(summary.skippedNoCredits, 7, "the rest are left, not written as doomed rows");
  assert.equal(remindersFor(supabase).length, 3);
});

await test("E3: messages already queued are charged against the budget, not double-spent", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }], {
    credits: 2,
    messages: [
      { id: "pending-1", organization_id: ORG, status: "queued", origin: "single" },
      { id: "pending-2", organization_id: ORG, status: "processing", origin: "single" },
    ],
  });
  assert.equal(await resolveReminderBudget(supabase, ORG), 0);
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 0, "a backlog and a fresh run must not plan to spend the same credits");
});

await test("E4: auto notifications OFF means not eligible for anything automatic", async () => {
  const supabase = seed({ autoNotifications: false });
  const state = await resolveAutoNotificationState(supabase, ORG);
  assert.equal(state.enabled, false);
  assert.equal(state.reason, "disabled");
});

await test("E5: a disconnected integration is not eligible", async () => {
  const supabase = seed({ status: "disconnected" });
  const state = await resolveAutoNotificationState(supabase, ORG);
  assert.equal(state.enabled, false);
  assert.equal(state.reason, "not_connected");
});

await test("E6: eligibility needs a full message's worth of credit, not merely > 0", async () => {
  const supabase = seed({ credits: 0 });
  const state = await resolveAutoNotificationState(supabase, ORG);
  assert.equal(state.enabled, false);
  assert.equal(state.reason, "no_credits");

  const ok = await resolveAutoNotificationState(seed({ credits: 5 }), ORG);
  assert.equal(ok.enabled, true);
  assert.equal(ok.creditBalance, 5);
});

await test("E8: eligibility reports the receipt switch, defaulting to ON for a gym that predates it", async () => {
  const legacy = await resolveAutoNotificationState(seed({ credits: 5 }), ORG);
  assert.equal(legacy.enabled && legacy.receiptsEnabled, true);
  const off = await resolveAutoNotificationState(seed({ credits: 5, receiptEnabled: false }), ORG);
  assert.equal(off.enabled, true, "master on is still reported as enabled");
  assert.equal(off.receiptsEnabled, false);
});

await test("E7: an org with no integration row at all resolves closed, not open", async () => {
  const supabase = createFakeSupabase({});
  const state = await resolveAutoNotificationState(supabase, "org-unknown");
  assert.equal(state.enabled, false, "automatic messaging must never default to ON");
});

// ════════════════════════════════════════════════════════════════════════════
// 5. Members who must not be messaged
// ════════════════════════════════════════════════════════════════════════════

await test("M1: a member with no phone number is skipped and costs nothing", async () => {
  const supabase = build([{ id: "m1", daysOut: 3, phone: null }]);
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 0);
  assert.equal(summary.skippedNoPhone, 1);
  assert.equal(remindersFor(supabase).length, 0);
});

await test("M2: a deleted member is never reminded, even though their terms survive deletion", async () => {
  const supabase = build([{ id: "m1", daysOut: 3, deleted: "2026-01-01T00:00:00Z" }]);
  const summary = await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  assert.equal(summary.queued, 0);
  assert.equal(summary.skippedNoPhone, 1, "counted as unreachable rather than silently vanishing");
});

await test("M3: cancelled and frozen terms are not reminded", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  supabase.db.tables.member_subscriptions[0].status = "cancelled";
  assert.equal((await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3)).queued, 0);

  supabase.db.tables.member_subscriptions[0].status = "frozen";
  assert.equal(
    (await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3)).queued,
    0,
    "a frozen term has not lapsed — the dashboard excludes it from expiring too",
  );
});

// ════════════════════════════════════════════════════════════════════════════
// 6. Multi-tenant isolation
// ════════════════════════════════════════════════════════════════════════════

await test("T1: one gym's run never touches another gym's members or credits", async () => {
  const supabase = build([{ id: "m1", daysOut: 3 }]);
  supabase.db.tables.members.push({
    id: "m-other",
    organization_id: ORG_B,
    first_name: "Other",
    last_name: null,
    phone_e164: "+919000000000",
    deleted_at: null,
  });
  supabase.db.tables.member_subscriptions.push({
    id: "sub-other",
    organization_id: ORG_B,
    member_id: "m-other",
    group_id: "grp-main",
    status: "active",
    deleted_at: null,
    start_date: plusDays(TODAY, -30),
    end_date: plusDays(TODAY, 3),
    plan_name_snapshot: "Monthly",
  });

  await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  const created = remindersFor(supabase);
  assert.equal(created.length, 1);
  assert.equal(created[0].organization_id, ORG);
  assert.equal(created[0].member_id, "m1");

  const otherBalance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG_B);
  assert.equal(otherBalance.balance, 100, "Gym B's credits are untouched by Gym A's run");
});

await test("T2: one gym exhausting credits mid-drain does not stop another gym's messages", async () => {
  const supabase = seed({ credits: 0 });
  supabase.db.tables.members = [
    { id: "m1", organization_id: ORG, status: "active", deleted_at: null, whatsapp_opt_out: false },
    { id: "m2", organization_id: ORG, status: "active", deleted_at: null, whatsapp_opt_out: false },
    { id: "m3", organization_id: ORG_B, status: "active", deleted_at: null, whatsapp_opt_out: false },
  ];
  supabase.db.tables.whatsapp_messages = [
    { id: "a-1", organization_id: ORG, status: "queued", origin: "cron_reminder", template_name: "membership_expiry", category: "utility", attempts: 0, max_attempts: 5, member_id: "m1", phone_number_e164: "+911", payload: { variables: ["A", "Gym", "1 Jan"] } },
    { id: "a-2", organization_id: ORG, status: "queued", origin: "cron_reminder", template_name: "membership_expiry", category: "utility", attempts: 0, max_attempts: 5, member_id: "m2", phone_number_e164: "+912", payload: { variables: ["B", "Gym", "1 Jan"] } },
    { id: "b-1", organization_id: ORG_B, status: "queued", origin: "cron_reminder", template_name: "membership_expiry", category: "utility", attempts: 0, max_attempts: 5, member_id: "m3", phone_number_e164: "+913", payload: { variables: ["C", "Gym", "1 Jan"] } },
  ];
  metaAutoSucceed = true;
  const summary = await drainWhatsAppQueue(supabase, { batchSize: 10, maxBatches: 3 });

  assert.equal(summary.sent, 1, "Gym B's message still goes out");
  const msgs = supabase.db.tables.whatsapp_messages;
  assert.equal(msgs.find((m) => m.id === "b-1").status, "sent");
  assert.equal(msgs.find((m) => m.id === "a-1").status, "skipped");
  // The second one is put back untouched rather than skipped: one refusal is
  // enough to stop spending round trips on that tenant for this run.
  assert.equal(msgs.find((m) => m.id === "a-2").status, "queued");
});

// ════════════════════════════════════════════════════════════════════════════
// 7. Failure handling
// ════════════════════════════════════════════════════════════════════════════

await test("F1: one member's Meta failure does not stop the others", async () => {
  const supabase = seed({ credits: 100 });
  supabase.db.tables.members = ["a", "b", "c", "d"].map((k) => ({
    id: `m-${k}`, organization_id: ORG, status: "active", deleted_at: null, whatsapp_opt_out: false,
  }));
  supabase.db.tables.whatsapp_messages = ["a", "b", "c", "d"].map((k) => ({
    id: `q-${k}`,
    organization_id: ORG,
    status: "queued",
    origin: "cron_reminder",
    template_name: "membership_expiry",
    category: "utility",
    attempts: 0,
    max_attempts: 5,
    member_id: `m-${k}`,
    phone_number_e164: "+919876543210",
    payload: { variables: ["X", "Iron Yard", "1 Jan"] },
  }));

  // B fails permanently (bad recipient); the rest succeed.
  metaQueue.push({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.a" }] }) });
  queueMetaError(131030, "This number can't receive messages yet.");
  metaQueue.push({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.c" }] }) });
  metaQueue.push({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.d" }] }) });

  const summary = await drainWhatsAppQueue(supabase, { batchSize: 10, maxBatches: 2 });
  assert.equal(summary.sent, 3);
  assert.equal(summary.failed, 1);
  const failed = supabase.db.tables.whatsapp_messages.find((m) => m.id === "q-b");
  assert.equal(failed.status, "failed");
  assert.ok(failed.error_message, "the reason is recorded, not swallowed");
});

// ════════════════════════════════════════════════════════════════════════════
// 8. Automatic payment receipts
// ════════════════════════════════════════════════════════════════════════════

function seedPayment(supabase, overrides = {}) {
  supabase.db.tables.payments = [
    {
      id: "pay-1",
      organization_id: ORG,
      member_id: "m1",
      amount_minor: 280000,
      currency: "INR",
      status: "succeeded",
      ...overrides,
    },
  ];
  supabase.db.tables.members = [
    { id: "m1", organization_id: ORG, first_name: "Priya", last_name: "S", phone_e164: "+919876543210", status: "active", deleted_at: null },
  ];
}

await test("P1: a succeeded payment sends one receipt and spends one credit", async () => {
  const supabase = seed({ credits: 10 });
  seedPayment(supabase);
  metaAutoSucceed = true;
  const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  assert.equal(outcome.outcome, "sent");

  const rows = supabase.db.tables.whatsapp_messages.filter((m) => m.origin === "auto_receipt");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].payment_id, "pay-1");
  assert.equal(rows[0].status, "sent");
  assert.equal(lastMetaRequestBody.biz_opaque_callback_data, rows[0].id);
  assert.equal(supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG).balance, 9);
});

await test("P2: calling it four times for one payment sends once and charges once", async () => {
  // recordPayment, the Razorpay payment.captured webhook, the order.paid
  // webhook and a post-deploy retry can all land on the same payment.
  const supabase = seed({ credits: 10 });
  seedPayment(supabase);
  metaAutoSucceed = true;
  const outcomes = [];
  for (let i = 0; i < 4; i += 1) {
    outcomes.push(await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" }));
  }
  assert.equal(outcomes.filter((o) => o.outcome === "sent").length, 1);
  assert.equal(outcomes.filter((o) => o.outcome === "duplicate").length, 3);
  assert.equal(supabase.db.tables.whatsapp_messages.filter((m) => m.origin === "auto_receipt").length, 1);
  assert.equal(supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG).balance, 9);
  assert.equal(metaCallCount, 1, "Meta is called exactly once for one payment");
});

await test("P3: concurrent calls for one payment still send once", async () => {
  const supabase = seed({ credits: 10 });
  seedPayment(supabase);
  metaAutoSucceed = true;
  const outcomes = await Promise.all(
    Array.from({ length: 4 }, () =>
      sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" }),
    ),
  );
  assert.equal(outcomes.filter((o) => o.outcome === "sent").length, 1);
  assert.equal(supabase.db.tables.whatsapp_messages.filter((m) => m.origin === "auto_receipt").length, 1);
});

await test("P4: auto notifications off means no receipt and no Meta call", async () => {
  const supabase = seed({ autoNotifications: false });
  seedPayment(supabase);
  const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  assert.equal(outcome.outcome, "skipped");
  assert.equal(outcome.reason, "disabled");
  assert.equal(metaCallCount, 0);
  assert.equal((supabase.db.tables.whatsapp_messages ?? []).length, 0);
});

await test("P4b: the receipt switch off means no receipt, no Meta call and no credit spent — even with automation on", async () => {
  const supabase = seed({ receiptEnabled: false, credits: 10 });
  seedPayment(supabase);
  const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  assert.equal(outcome.outcome, "skipped");
  assert.equal(outcome.reason, "receipts_off");
  assert.equal(metaCallCount, 0);
  assert.equal((supabase.db.tables.whatsapp_messages ?? []).length, 0);
  assert.equal(supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG).balance, 10);
});

await test("P4c: the receipt switch is independent of the reminder switches", async () => {
  const supabase = seed({ receiptEnabled: true, credits: 10 });
  supabase.db.tables.whatsapp_integrations.find((r) => r.organization_id === ORG).expiry_reminder_enabled = false;
  seedPayment(supabase);
  metaAutoSucceed = true;
  const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  assert.equal(outcome.outcome, "sent");
});

await test("P5: WhatsApp not configured means no receipt and no Meta call", async () => {
  const supabase = seed({ status: "disconnected" });
  seedPayment(supabase);
  const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  assert.equal(outcome.outcome, "skipped");
  assert.equal(outcome.reason, "not_connected");
  assert.equal(metaCallCount, 0);
});

await test("P6: no credits means no receipt and no Meta call", async () => {
  const supabase = seed({ credits: 0 });
  seedPayment(supabase);
  const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  assert.equal(outcome.outcome, "skipped");
  assert.equal(outcome.reason, "no_credits");
  assert.equal(metaCallCount, 0);
});

await test("P7: a payment that is no longer succeeded gets no receipt", async () => {
  for (const status of ["pending_confirmation", "refunded", "cancelled"]) {
    const supabase = seed({ credits: 10 });
    seedPayment(supabase, { status });
    const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
    assert.equal(outcome.outcome, "skipped", `status ${status} must not produce a receipt`);
    assert.equal(outcome.reason, "not_succeeded");
  }
  assert.equal(metaCallCount, 0);
});

await test("P8: a member with no phone, or a deleted member, gets no receipt", async () => {
  const noPhone = seed({ credits: 10 });
  seedPayment(noPhone);
  noPhone.db.tables.members[0].phone_e164 = null;
  assert.equal((await sendAutoPaymentReceipt(noPhone, { organizationId: ORG, gymName: "G", paymentId: "pay-1" })).reason, "no_phone");

  const deleted = seed({ credits: 10 });
  seedPayment(deleted);
  deleted.db.tables.members[0].deleted_at = "2026-01-01T00:00:00Z";
  assert.equal((await sendAutoPaymentReceipt(deleted, { organizationId: ORG, gymName: "G", paymentId: "pay-1" })).reason, "member_inactive");

  const inactive = seed({ credits: 10 });
  seedPayment(inactive);
  inactive.db.tables.members[0].status = "inactive";
  assert.equal((await sendAutoPaymentReceipt(inactive, { organizationId: ORG, gymName: "G", paymentId: "pay-1" })).reason, "member_inactive");
  assert.equal(metaCallCount, 0);
});

await test("P8b: a queued message is skipped when its member is archived before dispatch", async () => {
  const supabase = seed({ credits: 10 });
  supabase.db.tables.members = [
    { id: "m1", organization_id: ORG, status: "left", deleted_at: "2026-01-01T00:00:00Z", whatsapp_opt_out: false },
  ];
  supabase.db.tables.whatsapp_messages = [
    { id: "q-archived", organization_id: ORG, status: "queued", origin: "cron_reminder", template_name: "membership_expiry", category: "utility", attempts: 0, max_attempts: 5, member_id: "m1", phone_number_e164: "+919876543210", payload: { variables: ["Priya", "Iron Yard", "1 Jan"] } },
  ];
  const summary = await drainWhatsAppQueue(supabase, { batchSize: 10, maxBatches: 1 });
  assert.equal(summary.skipped, 1);
  assert.equal(supabase.db.tables.whatsapp_messages[0].status, "skipped");
  assert.equal(metaCallCount, 0);
  assert.equal(supabase.db.tables.whatsapp_credit_balances[0].balance, 10);
});

await test("P9: a Meta failure is reported and recorded, never thrown into the payment path", async () => {
  const supabase = seed({ credits: 10 });
  seedPayment(supabase);
  queueMetaError(132000, "Template param count mismatch.");
  const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  assert.equal(outcome.outcome, "failed", "returned, not thrown — the payment stays committed");
  const row = supabase.db.tables.whatsapp_messages.find((m) => m.origin === "auto_receipt");
  assert.equal(row.status, "failed");
  assert.ok(row.error_message);
});

await test("P10: a transient Meta failure leaves the row queued for the cron to retry", async () => {
  const supabase = seed({ credits: 10 });
  seedPayment(supabase);
  queueMetaError(4, "Application request limit reached.", 429);
  const outcome = await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  assert.equal(outcome.outcome, "queued");
  const row = supabase.db.tables.whatsapp_messages.find((m) => m.origin === "auto_receipt");
  assert.equal(row.status, "queued");
  assert.equal(row.attempts, 1, "the payment request is never re-sent inline");
  assert.equal(metaCallCount, 1, "one receipt attempt means one Meta send request");
  assert.ok(row.next_attempt_at, "backoff is set, so the queue worker picks it up later");
});

await test("P11: an ambiguous network failure is not retried before webhook reconciliation", async () => {
  const supabase = seed({ credits: 10 });
  seedPayment(supabase);
  metaQueue.push({ throwNetworkError: true });
  await sendAutoPaymentReceipt(supabase, { organizationId: ORG, gymName: "Iron Yard", paymentId: "pay-1" });
  const row = supabase.db.tables.whatsapp_messages.find((m) => m.origin === "auto_receipt");
  assert.equal(row.status, "queued");
  assert.equal(row.attempts, 1);
  assert.equal(metaCallCount, 1, "an ambiguous first response must not cause an immediate second send");
  assert.ok(
    new Date(row.next_attempt_at).getTime() >= Date.now() + 4 * 60 * 1000,
    "the signed callback gets time to reconcile an accepted send before retry",
  );
});

await test("P12: an unexpected inline failure releases the receipt for the next worker tick", async () => {
  const supabase = seed({ credits: 10 });
  seedPayment(supabase);
  globalThis.__testRateLimitAllow = "throw";

  const outcome = await sendAutoPaymentReceipt(supabase, {
    organizationId: ORG,
    gymName: "Iron Yard",
    paymentId: "pay-1",
  });

  assert.equal(outcome.outcome, "queued");
  const row = supabase.db.tables.whatsapp_messages.find((message) => message.origin === "auto_receipt");
  assert.equal(row.status, "queued");
  assert.equal(row.locked_at, null);
  assert.ok(new Date(row.next_attempt_at).getTime() <= Date.now());
});

// ════════════════════════════════════════════════════════════════════════════
// 9. The post-expiry message (0073) — one shot, RECENTLY_EXPIRED_DAYS after
//    end_date, independent of the ladder above.
// ════════════════════════════════════════════════════════════════════════════

const expiredFor = (supabase) =>
  (supabase.db.tables.whatsapp_messages ?? []).filter(
    (m) => m.origin === "cron_reminder" && m.template_name === "membership_expired",
  );

await test("EXP1: a membership that lapsed the configured number of days ago gets exactly one message", async () => {
  const supabase = build([{ id: "m1", daysOut: -RECENTLY_EXPIRED_DAYS }]);
  const summary = await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  assert.equal(summary.queued, 1);
  const [msg] = expiredFor(supabase);
  assert.equal(msg.reminder_offset_days, -RECENTLY_EXPIRED_DAYS, "negative — days AFTER expiry, not before");
  assert.equal(msg.reminder_due_date, plusDays(TODAY, -RECENTLY_EXPIRED_DAYS), "anchored on the expiry date itself");
  assert.equal(msg.subscription_id, "sub-m1");
  assert.equal(msg.status, "queued");
});

await test("EXP2: on the expiry day itself the 'expired today' template is queued — and the day-after one is not", async () => {
  const supabase = build([{ id: "m1", daysOut: 0 }]);
  const summary = await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  assert.equal(summary.queued, 1);
  assert.equal(expiredFor(supabase).length, 0, "the day-after template waits for tomorrow");
  const [msg] = (supabase.db.tables.whatsapp_messages ?? []).filter(
    (m) => m.origin === "cron_reminder" && m.template_name === "membership_expired_today",
  );
  assert.ok(msg, "an expired-today row exists");
  assert.equal(msg.reminder_offset_days, 0);
  assert.equal(msg.reminder_due_date, TODAY);
  assert.deepEqual(Object.keys(msg.payload.namedVariables).sort(), ["contact_gym_name", "gym_name", "memberhship_name", "name"]);

  // Re-running the same day never sends it twice.
  assert.equal((await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW)).queued, 0);

  // The next day the same membership gets the day-after message, once.
  const tomorrow = plusDays(TODAY, 1);
  assert.equal((await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW, tomorrow)).queued, 1);
  assert.equal(expiredFor(supabase).length, 1);
  assert.equal(expiredFor(supabase)[0].reminder_offset_days, -RECENTLY_EXPIRED_DAYS);
});

await test("EXP3: past the window — lapsed longer ago than the configured days — gets nothing (one shot, not a catch-up)", async () => {
  const supabase = build([{ id: "m1", daysOut: -(RECENTLY_EXPIRED_DAYS + 3) }]);
  const summary = await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  assert.equal(summary.queued, 0);
  assert.equal(expiredFor(supabase).length, 0);
});

await test("EXP4: re-running the same day never re-sends the same membership", async () => {
  const supabase = build([{ id: "m1", daysOut: -RECENTLY_EXPIRED_DAYS }]);
  await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  const second = await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  assert.equal(second.queued, 0);
  assert.equal(second.duplicate, 1);
  assert.equal(expiredFor(supabase).length, 1);
});

await test("EXP5: a renewed member is never told their membership expired", async () => {
  const supabase = build([{ id: "m1", daysOut: -RECENTLY_EXPIRED_DAYS }]);
  const old = supabase.db.tables.member_subscriptions.find((s) => s.id === "sub-m1");
  supabase.db.tables.member_subscriptions.push({
    id: "sub-m1-renewal",
    organization_id: ORG,
    member_id: "m1",
    group_id: "grp-main",
    status: "active",
    deleted_at: null,
    start_date: plusDays(old.end_date, 1),
    end_date: plusDays(old.end_date, 31),
    plan_name_snapshot: "Monthly",
  });
  const summary = await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  assert.equal(summary.queued, 0);
  assert.equal(summary.skippedRenewed, 1);
  assert.equal(expiredFor(supabase).length, 0);
});

await test("EXP6: no credits — nothing is queued, nothing is charged", async () => {
  const supabase = build([{ id: "m1", daysOut: -RECENTLY_EXPIRED_DAYS }], { credits: 0 });
  const summary = await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  assert.equal(summary.queued, 0);
  assert.equal(expiredFor(supabase).length, 0);
});

await test("EXP7: no phone on file is skipped, not an error", async () => {
  const supabase = build([{ id: "m1", daysOut: -RECENTLY_EXPIRED_DAYS, phone: null }]);
  const summary = await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  assert.equal(summary.queued, 0);
  assert.equal(summary.skippedNoPhone, 1);
});

await test("EXP8: the before-expiry ladder and the post-expiry message never collide for the same membership", async () => {
  // A member exactly at the ladder's day-3 rung, run alongside a different
  // member exactly at the post-expiry window — two independent switches,
  // one queue, no shared dedupe key between them.
  const supabase = build([
    { id: "ladder-member", daysOut: 3 },
    { id: "expired-member", daysOut: -RECENTLY_EXPIRED_DAYS },
  ]);
  await enqueueExpiryRemindersForOrganization(supabase, ORG_ROW, 3);
  await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);

  const ladderMsgs = remindersFor(supabase).filter((m) => m.template_name === "membership_expiry");
  const expiredMsgs = expiredFor(supabase);
  assert.equal(ladderMsgs.length, 1);
  assert.equal(expiredMsgs.length, 1);
  assert.equal(ladderMsgs[0].reminder_offset_days, 3);
  assert.equal(expiredMsgs[0].reminder_offset_days, -RECENTLY_EXPIRED_DAYS);
});

await test("EXP9: multi-tenant isolation holds for the post-expiry message too", async () => {
  const supabase = build([{ id: "m1", daysOut: -RECENTLY_EXPIRED_DAYS, org: ORG_B }]);
  const summary = await enqueueExpiredRemindersForOrganization(supabase, ORG_ROW);
  assert.equal(summary.queued, 0, "org-2's expiring member is invisible to org-1's run");
  assert.equal(expiredFor(supabase).length, 0);
});

// ── Report ──────────────────────────────────────────────────────────────────

const total = passed + failures.length;
for (const { name, error } of failures) {
  console.error(`FAIL  ${name}\n      ${error.stack ?? error}\n`);
}
console.log(`\n${passed}/${total} WhatsApp auto-notification tests passed`);
if (failures.length > 0) process.exit(1);
