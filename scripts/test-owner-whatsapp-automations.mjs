/**
 * Pure edge-matrix coverage for the Gym Owner WhatsApp automation.
 * Database constraints/RLS are verified separately by the Supabase reset;
 * existing WhatsApp suites cover queue retries and webhook state changes.
 */
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
process.env.WHATSAPP_MANAGED_WABA_ID ??= "managed-waba-test";
process.env.WHATSAPP_MANAGED_PHONE_NUMBER_ID ??= "managed-phone-test";
process.env.WHATSAPP_MANAGED_ACCESS_TOKEN ??= "managed-token-test";
process.env.MYFITDESK_APP_BASE_URL ??= "https://dev.myfitdesk.app";
// The daily brief is paused by default; these tests cover the feature itself.
process.env.OWNER_DAILY_BRIEF_ENABLED = "true";

import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

const {
  calendarDayDifference,
  currentCreditThreshold,
  currentInactivityMilestone,
  isWithinDeliveryWindow,
  localDateParts,
  ownerNotificationKeys,
  ownerTemplateParameter,
  subscriptionReminderStage,
  subscriptionReminderStatus,
  whatsappCreditCycle,
} = await import("@/features/owner-notifications/rules");
const { buildDailyBrief, buildTodaySummary, buildYesterdaySummary } = await import("@/features/owner-notifications/daily-brief");
const { addDaysIso } = await import("@/core/membership/status");
const { startOfZonedDayUtcIso } = await import("@/core/dates/timezone");
const { dispatchOwnerNotificationToMeta, OwnerNotificationSkipError } = await import("@/features/owner-notifications/dispatch");
const { discoverOwnerNotifications } = await import("@/features/owner-notifications/discovery");
const { DEFAULT_CREDIT_THRESHOLDS } = await import("@/features/owner-notifications/config");
const { parseWhatsAppWebhookPayload } = await import("@/features/whatsapp/server/webhook");

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    throw error;
  }
}

async function asyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    throw error;
  }
}

console.log("\nGym Owner WhatsApp automation");

test("daily brief includes non-zero business metrics", () => {
  const text = buildYesterdaySummary({
    collectionsMinor: 125000,
    paymentsReceived: 3,
    newMembers: 2,
    renewals: 1,
    productSalesMinor: 15000,
    expensesMinor: 40000,
    newLeads: 4,
    leadsConverted: 1,
  });
  assert.match(text, /Collections/);
  assert.match(text, /Payments received: 3/);
  assert.match(text, /Membership renewals: 1/);
  assert.match(text, /Leads converted: 1/);
});

test("zero-activity yesterday uses the exact fallback", () => {
  assert.equal(
    buildYesterdaySummary({
      collectionsMinor: 0,
      paymentsReceived: 0,
      newMembers: 0,
      renewals: 0,
      productSalesMinor: 0,
      expensesMinor: 0,
      newLeads: 0,
      leadsConverted: 0,
    }),
    "No major activity recorded yesterday.",
  );
});

test("no action today uses the exact fallback", () => {
  assert.equal(
    buildTodaySummary({ expiring: [], expiredCount: 0, leadFollowUps: 0, lowInventory: 0 }),
    "✅ No important actions require your attention today.",
  );
});

test("one expiring member includes safe phone and plan fallbacks", () => {
  const text = buildTodaySummary({
    expiring: [{ name: "Asha", phone: null, plan: null }],
    expiredCount: 0,
    leadFollowUps: 0,
    lowInventory: 0,
  });
  assert.match(text, /Members expiring today: 1/);
  assert.match(text, /Asha — Phone unavailable — Plan unavailable/);
});

test("more than five expiring members are capped with a remaining count", () => {
  const expiring = Array.from({ length: 8 }, (_, index) => ({
    name: `Member ${index + 1}`,
    phone: null,
    plan: "Monthly",
  }));
  const text = buildTodaySummary({ expiring, expiredCount: 2, leadFollowUps: 3, lowInventory: 1 });
  assert.match(text, /\+3 more members/);
  assert.doesNotMatch(text, /Member 6/);
  assert.match(text, /Members already expired: 2/);
  assert.match(text, /Lead follow-ups due: 3/);
  assert.match(text, /Low inventory alerts: 1/);
});

test("timezone calculation crosses UTC midnight correctly", () => {
  const instant = new Date("2026-09-27T20:00:00.000Z");
  assert.deepEqual(localDateParts(instant, "Asia/Kolkata"), { date: "2026-09-28", minutes: 90 });
  assert.deepEqual(localDateParts(instant, "America/New_York"), { date: "2026-09-27", minutes: 960 });
  assert.equal(isWithinDeliveryWindow(new Date("2026-09-27T02:45:00.000Z"), "Asia/Kolkata", "08:00:00"), true);
  assert.equal(isWithinDeliveryWindow(new Date("2026-09-27T01:45:00.000Z"), "Asia/Kolkata", "08:00:00"), false);
});

test("subscription reminders occur only at 3, 2, 1 and 0 local days", () => {
  assert.deepEqual([4, 3, 2, 1, 0, -1].map(subscriptionReminderStage), [null, "3_days", "2_days", "1_day", "expiry_day", null]);
  assert.equal(subscriptionReminderStatus("1_day"), "1 day remaining");
  assert.equal(subscriptionReminderStatus("expiry_day"), "Expires today");
  assert.equal(calendarDayDifference("2026-09-27", "2026-09-30"), 3);
});

test("IST test and morning schedules never send before the selected time", () => {
  assert.equal(isWithinDeliveryWindow(new Date("2026-10-01T07:29:59Z"), "Asia/Kolkata", "13:00:00"), false);
  assert.equal(isWithinDeliveryWindow(new Date("2026-10-01T07:30:00Z"), "Asia/Kolkata", "13:00:00"), true);
  assert.equal(isWithinDeliveryWindow(new Date("2026-10-01T08:30:00Z"), "Asia/Kolkata", "13:00:00"), false);
  assert.equal(isWithinDeliveryWindow(new Date("2026-10-02T00:30:00Z"), "Asia/Kolkata", "06:00:00"), true);
});

test("brief summary parameters preserve sections without Meta-invalid whitespace", () => {
  assert.equal(ownerTemplateParameter("Collections: ₹500\n\nNew members: 2\t    paid"), "Collections: ₹500 • New members: 2 paid");
  assert.equal(ownerTemplateParameter("   "), "—");
});

await asyncTest("default dates roll over at IST midnight even on a UTC host", async () => {
  const { todayIsoDate } = await import("@/core/dates/add-days");
  assert.equal(todayIsoDate(new Date("2026-09-30T18:29:59Z")), "2026-09-30");
  assert.equal(todayIsoDate(new Date("2026-09-30T18:30:00Z")), "2026-10-01");
});

test("credit alerts choose one most-urgent band and recharge changes the cycle key", () => {
  const thresholds = [100, 50, 20, 0];
  assert.equal(currentCreditThreshold(101, thresholds), null);
  assert.equal(currentCreditThreshold(100, thresholds), 100);
  assert.equal(currentCreditThreshold(49, thresholds), 50);
  assert.equal(currentCreditThreshold(19, thresholds), 20);
  assert.equal(currentCreditThreshold(0, thresholds), 0);
  assert.notEqual(
    ownerNotificationKeys.lowCredits("org-a", 500, 50),
    ownerNotificationKeys.lowCredits("org-a", 700, 50),
  );
});

test("inactivity selects one reached milestone and a new activity cycle gets a new key", () => {
  assert.equal(currentInactivityMilestone(2), null);
  assert.equal(currentInactivityMilestone(3), 3);
  assert.equal(currentInactivityMilestone(8), 7);
  assert.equal(currentInactivityMilestone(30), 14);
  assert.notEqual(
    ownerNotificationKeys.inactivity("org-a", "owner-a", "cycle-1", 3),
    ownerNotificationKeys.inactivity("org-a", "owner-a", "cycle-2", 3),
  );
});

test("idempotency keys are stable for retries and tenant-isolated", () => {
  const first = ownerNotificationKeys.dailyBrief("org-a", "2026-09-27");
  assert.equal(first, ownerNotificationKeys.dailyBrief("org-a", "2026-09-27"));
  assert.notEqual(first, ownerNotificationKeys.dailyBrief("org-b", "2026-09-27"));
  assert.notEqual(first, ownerNotificationKeys.dailyBrief("org-a", "2026-09-28"));
  assert.notEqual(
    ownerNotificationKeys.subscriptionExpiry("org-a", "2026-09-30", "3_days"),
    ownerNotificationKeys.subscriptionExpiry("org-a", "2026-09-30", "2_days"),
  );
});

let liveTemplateStatus = "APPROVED";
let liveTemplateCategory = "UTILITY";
let sentMessageCount = 0;
let lastSendRequestBody = null;
let liveTemplateParameterFormat = "POSITIONAL";
let liveTemplateBody = "Owner update";
globalThis.fetch = async (url, init = {}) => {
  const href = String(url);
  if (href.includes("/message_templates?")) {
    const name = new URL(href).searchParams.get("name");
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: [{
          name,
          status: liveTemplateStatus,
          category: liveTemplateCategory,
          language: "en",
          parameter_format: liveTemplateParameterFormat,
          components: [{ type: "BODY", text: liveTemplateBody }],
        }],
      }),
    };
  }
  if (href.includes("/subscribed_apps")) {
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  }
  if (href.includes("/messages") && init.method === "POST") {
    sentMessageCount += 1;
    lastSendRequestBody = JSON.parse(String(init.body));
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.owner-${sentMessageCount}` }] }) };
  }
  throw new Error(`Unexpected Graph request: ${href}`);
};

function dispatchSeed(overrides = {}) {
  return createFakeSupabase({
    organizations: [{ id: "org-a", name: "Iron Yard", deletion_requested_at: null }],
    staff_memberships: [{
      organization_id: "org-a",
      user_id: "owner-a",
      role: "owner",
      first_name: "Asha",
      last_name: "Patel",
      phone_e164: "+919876543210",
      access_status: "active",
      deletion_requested_at: null,
    }],
    organization_subscriptions: [{
      organization_id: "org-a",
      status: "active",
      current_period_end: "2026-09-30T18:29:59.000Z",
      package_id: "plan-a",
      platform_packages: { name: "Growth" },
    }],
    owner_activity_state: [{
      organization_id: "org-a",
      owner_user_id: "owner-a",
      last_active_at: "2026-09-20T00:00:00.000Z",
      inactivity_cycle_started_at: "cycle-a",
    }],
    whatsapp_credit_balances: [{ organization_id: "org-a", balance: 19, purchased_total: 500, used_total: 481 }],
    whatsapp_messages: [{ id: "message-a", organization_id: "org-a", category: "utility", status: "processing" }],
    whatsapp_platform_status: [],
    ...overrides,
  });
}

function queuedRow(type, payload, overrides = {}) {
  return {
    id: "message-a",
    organization_id: "org-a",
    recipient_user_id: "owner-a",
    phone_number_e164: "+919876543210",
    notification_type: type,
    template_name: type,
    payload,
    deep_link: "https://app.myfitdesk.com/dashboard",
    web_fallback_url: "https://app.myfitdesk.com/dashboard",
    ...overrides,
  };
}

async function expectSkip(reason, work) {
  await assert.rejects(work, (error) => error instanceof OwnerNotificationSkipError && error.reason === reason);
}

await asyncTest("pending and rejected templates are explicit permanent skips", async () => {
  liveTemplateStatus = "PENDING";
  await expectSkip("TEMPLATE_NOT_APPROVED", () => dispatchOwnerNotificationToMeta(
    dispatchSeed(),
    queuedRow("subscription_expiry_reminder", { expectedPeriodEnd: "2026-09-30T18:29:59.000Z" }),
  ));
  liveTemplateStatus = "REJECTED";
  await expectSkip("TEMPLATE_REJECTED", () => dispatchOwnerNotificationToMeta(
    dispatchSeed(),
    queuedRow("subscription_expiry_reminder", { expectedPeriodEnd: "2026-09-30T18:29:59.000Z" }),
  ));
});

await asyncTest("invalid owner phone is rejected before any Meta send", async () => {
  liveTemplateStatus = "APPROVED";
  const supabase = dispatchSeed();
  supabase.db.tables.staff_memberships[0].phone_e164 = "not-a-phone";
  const before = sentMessageCount;
  await expectSkip("INVALID_OWNER_PHONE", () => dispatchOwnerNotificationToMeta(
    supabase,
    queuedRow("subscription_expiry_reminder", { expectedPeriodEnd: "2026-09-30T18:29:59.000Z" }),
  ));
  assert.equal(sentMessageCount, before);
});

await asyncTest("subscription date changes suppress the already queued stage", async () => {
  liveTemplateStatus = "APPROVED";
  await expectSkip("SUBSCRIPTION_RENEWED", () => dispatchOwnerNotificationToMeta(
    dispatchSeed(),
    queuedRow("subscription_expiry_reminder", {
      expectedPeriodEnd: "2026-09-29T18:29:59.000Z",
      expiryDate: "2026-09-30",
      status: "1 day remaining",
    }),
  ));
});

await asyncTest("recharge suppresses an old credit-cycle alert", async () => {
  liveTemplateStatus = "APPROVED";
  await expectSkip("CREDITS_RECHARGED", () => dispatchOwnerNotificationToMeta(
    dispatchSeed(),
    queuedRow("whatsapp_credits_low", { threshold: 20, creditCycle: 400 }),
  ));
});

test("grant cycles stay stable through spending/refunds and reset on a grant", () => {
  assert.deepEqual(DEFAULT_CREDIT_THRESHOLDS, [50, 20, 0]);
  assert.equal(currentCreditThreshold(51, DEFAULT_CREDIT_THRESHOLDS), null);
  assert.equal(currentCreditThreshold(50, DEFAULT_CREDIT_THRESHOLDS), 50);
  assert.equal(whatsappCreditCycle({ balance: 135, purchased_total: 0, used_total: 365 }), 500);
  assert.equal(whatsappCreditCycle({ balance: 50, purchased_total: 0, used_total: 450 }), 500);
  assert.equal(whatsappCreditCycle({ balance: 55, purchased_total: 0, used_total: 445 }), 500);
  assert.equal(whatsappCreditCycle({ balance: 150, purchased_total: 0, used_total: 450 }), 600);
});

await asyncTest("only the latest warning sends, and the zero-credit warning costs nothing", async () => {
  liveTemplateStatus = "APPROVED";
  liveTemplateBody = "{{1}} {{2}} {{3}} {{4}}";
  const seed = dispatchSeed({ whatsapp_credit_balances: [{ organization_id: "org-a", balance: 0, purchased_total: 0, used_total: 500 }] });
  await expectSkip("CREDIT_ALERT_SUPERSEDED", () => dispatchOwnerNotificationToMeta(seed,
    queuedRow("whatsapp_credits_low", { threshold: 50, creditCycle: 500 })));
  const before = sentMessageCount;
  const result = await dispatchOwnerNotificationToMeta(seed, queuedRow("whatsapp_credits_low", { threshold: 0, creditCycle: 500 }));
  assert.ok(result.metaMessageId);
  assert.equal(sentMessageCount, before + 1);
  assert.equal(seed.db.tables.whatsapp_credit_balances[0].balance, 0);
  assert.match(JSON.stringify(lastSendRequestBody), /automation is off/);
  assert.match(JSON.stringify(lastSendRequestBody), /Recharge/);
  liveTemplateBody = "Owner update";
});

await asyncTest("discovery queues at most three milestone alerts and re-arms after granted credits", async () => {
  const org = { id: "org-a", name: "Iron Yard", default_timezone: "Asia/Kolkata", deletion_requested_at: null };
  const seed = dispatchSeed({
    owner_whatsapp_automation_settings: [{ organization_id: "org-a", organizations: org, low_credit_alerts_enabled: true, daily_brief_time: "06:00:00" }],
    organization_subscriptions: [{ organization_id: "org-a", status: "trialing", current_period_end: "2027-01-01T00:00:00Z" }],
    whatsapp_credit_balances: [{ organization_id: "org-a", balance: 51, purchased_total: 0, used_total: 449 }],
  });
  const keys = new Set();
  const jobs = [];
  seed.rpc = async (name, args) => {
    assert.equal(name, "enqueue_owner_whatsapp_notifications");
    let added = 0;
    for (const job of args.p_jobs) {
      if (keys.has(job.idempotency_key)) continue;
      keys.add(job.idempotency_key); jobs.push(job); added += 1;
    }
    return { data: added, error: null };
  };
  const discover = () => discoverOwnerNotifications(seed, { now: new Date("2026-10-04T00:00:00Z"), onlyType: "whatsapp_credits_low" });
  const wallet = seed.db.tables.whatsapp_credit_balances[0];
  assert.equal((await discover()).queued, 0);
  for (const balance of [50, 20, 0]) {
    wallet.balance = balance; wallet.used_total = 500 - balance;
    assert.equal((await discover()).queued, 1);
    assert.equal((await discover()).queued, 0);
  }
  assert.deepEqual(jobs.map(j => j.payload.threshold), [50, 20, 0]);
  assert.ok(jobs.every(j => j.deep_link === "https://dev.myfitdesk.app/dashboard/whatsapp#buy-credits"));
  wallet.balance = 100;
  assert.equal((await discover()).queued, 0);
  wallet.balance = 50; wallet.used_total = 550;
  assert.equal((await discover()).queued, 1);
  assert.equal(jobs.at(-1).payload.creditCycle, 600);
  assert.equal((await discover()).queued, 0);
  wallet.balance = 0; wallet.used_total = 0;
  assert.equal((await discover()).queued, 0);
});

await asyncTest("expired subscriptions suppress inactivity reminders", async () => {
  liveTemplateStatus = "APPROVED";
  const supabase = dispatchSeed();
  supabase.db.tables.organization_subscriptions[0].current_period_end = "2020-01-01T00:00:00.000Z";
  await expectSkip("ACCOUNT_INELIGIBLE", () => dispatchOwnerNotificationToMeta(
    supabase,
    queuedRow("owner_inactivity_reminder", { cycleStartedAt: "cycle-a", milestone: 7, timeZone: "Asia/Kolkata" }),
  ));
});

await asyncTest("recipient lookup cannot cross tenant boundaries", async () => {
  liveTemplateStatus = "APPROVED";
  const supabase = dispatchSeed();
  supabase.db.tables.staff_memberships.push({
    organization_id: "org-b",
    user_id: "owner-b",
    role: "owner",
    first_name: "Other",
    last_name: "Owner",
    phone_e164: "+919999999999",
    access_status: "active",
    deletion_requested_at: null,
  });
  await expectSkip("ACCOUNT_INELIGIBLE", () => dispatchOwnerNotificationToMeta(
    supabase,
    queuedRow("subscription_expiry_reminder", { expectedPeriodEnd: "2026-09-30T18:29:59.000Z" }, { recipient_user_id: "owner-b" }),
  ));
});

await asyncTest("approved Meta category is recorded live and owner sends use zero customer-credit logic", async () => {
  liveTemplateStatus = "APPROVED";
  liveTemplateCategory = "MARKETING";
  const supabase = dispatchSeed();
  const result = await dispatchOwnerNotificationToMeta(
    supabase,
    queuedRow("subscription_expiry_reminder", {
      expectedPeriodEnd: "2026-09-30T18:29:59.000Z",
      expiryDate: "2026-10-01",
      status: "3 days remaining",
    }),
  );
  assert.equal(result.category, "marketing");
  assert.match(result.metaMessageId, /^wamid\.owner-/);
  assert.equal(supabase.db.tables.whatsapp_messages[0].category, "marketing");
  assert.equal((supabase.db.tables.whatsapp_credit_transactions ?? []).length, 0);
  assert.equal(lastSendRequestBody.biz_opaque_callback_data, "message-a");
});

test("signed status payloads retain opaque queue-row reconciliation data", () => {
  const { statuses } = parseWhatsAppWebhookPayload({
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: "managed-phone-test" },
          statuses: [{
            id: "wamid.owner-callback",
            status: "delivered",
            timestamp: "1790524800",
            biz_opaque_callback_data: "8b31e8da-dd56-4dbc-989d-dd68ad20e276",
          }],
        },
      }],
    }],
  });
  assert.equal(statuses[0].callbackData, "8b31e8da-dd56-4dbc-989d-dd68ad20e276");
});

await asyncTest("daily briefs send valid summary parameters for named and positional templates", async () => {
  const localDate = localDateParts(new Date(), "Asia/Kolkata").date;
  const yesterday = addDaysIso(localDate, -1);
  const paidAt = startOfZonedDayUtcIso(yesterday, "Asia/Kolkata");
  try {
    for (const format of ["NAMED", "POSITIONAL"]) {
      liveTemplateParameterFormat = format;
      liveTemplateBody = format === "NAMED"
        ? "{{owner_name}} {{gym_name}} {{summary_date}} {{yesterday_summary}} {{today_summary}}"
        : "{{1}} {{2}} {{3}} {{4}} {{5}}";
      const db = dispatchSeed({
        payments: [{ organization_id: "org-a", status: "succeeded", amount_minor: 50050, currency: "INR", paid_at: paidAt }],
        expenses: [{ organization_id: "org-a", expense_date: yesterday, total_amount_minor: 10025, currency: "INR" }],
      });
      const brief = await buildDailyBrief(db, { organizationId: "org-a", localDate, timeZone: "Asia/Kolkata" });
      await dispatchOwnerNotificationToMeta(db, queuedRow("daily_breif", { localDate, timeZone: "Asia/Kolkata" }));
      const parameters = lastSendRequestBody.template.components.find(c => c.type === "body").parameters;
      assert.equal(parameters.length, 5);
      for (const parameter of parameters) assert.doesNotMatch(parameter.text, /[\n\r\t]| {5}/);
      assert.match(parameters[3].text, /Collections:.* • .*Expenses:/);
      assert.equal(parameters[3].text, ownerTemplateParameter(brief.yesterdaySummary));
      assert.equal(parameters[4].text, ownerTemplateParameter(brief.todaySummary));
      assert.match(parameters[3].text, /₹500\.50/);
      if (format === "NAMED") assert.equal(parameters[3].parameter_name, "yesterday_summary");
    }
  } finally {
    liveTemplateParameterFormat = "POSITIONAL";
    liveTemplateBody = "Owner update";
  }
});

await asyncTest("a paused daily brief never reaches Meta, even for a valid queued job", async () => {
  process.env.OWNER_DAILY_BRIEF_ENABLED = "false";
  try {
    const before = sentMessageCount;
    await expectSkip("INSUFFICIENT_CONFIGURATION", () => dispatchOwnerNotificationToMeta(
      dispatchSeed(), queuedRow("daily_breif", { localDate: localDateParts(new Date(), "Asia/Kolkata").date, timeZone: "Asia/Kolkata" }),
    ));
    assert.equal(sentMessageCount, before);
  } finally {
    process.env.OWNER_DAILY_BRIEF_ENABLED = "true";
  }
});

await asyncTest("stale daily briefs never reach Meta", async () => {
  const before = sentMessageCount;
  const yesterday = addDaysIso(localDateParts(new Date(), "Asia/Kolkata").date, -1);
  await expectSkip("INSUFFICIENT_CONFIGURATION", () => dispatchOwnerNotificationToMeta(
    dispatchSeed(), queuedRow("daily_breif", { localDate: yesterday, timeZone: "Asia/Kolkata" }),
  ));
  assert.equal(sentMessageCount, before);
});

await asyncTest("a failed calculation query never sends a zero-activity brief", async () => {
  const db = dispatchSeed();
  const originalFrom = db.from.bind(db);
  db.from = (table) => {
    const query = originalFrom(table);
    if (table === "expenses") query.range = () => Promise.resolve({ data: null, count: null, error: { message: "database unavailable" } });
    return query;
  };
  const before = sentMessageCount;
  await assert.rejects(() => dispatchOwnerNotificationToMeta(db, queuedRow("daily_breif", {
    localDate: localDateParts(new Date(), "Asia/Kolkata").date, timeZone: "Asia/Kolkata",
  })), /database unavailable/);
  assert.equal(sentMessageCount, before);
});

await asyncTest("a failed balance check is retried instead of permanently skipping the daily brief", async () => {
  const db = dispatchSeed();
  const originalFrom = db.from.bind(db);
  db.from = (table) => {
    const query = originalFrom(table);
    if (table === "whatsapp_credit_balances") query.maybeSingle = () => Promise.resolve({ data: null, error: { message: "balance query unavailable" } });
    return query;
  };
  const before = sentMessageCount;
  await assert.rejects(() => dispatchOwnerNotificationToMeta(db, queuedRow("daily_breif", {
    localDate: localDateParts(new Date(), "Asia/Kolkata").date, timeZone: "Asia/Kolkata",
  })), (error) => !(error instanceof OwnerNotificationSkipError) && /balance query unavailable/.test(error.message));
  assert.equal(sentMessageCount, before);
});

console.log("\nAll owner automation edge-matrix checks passed.\n");
