/**
 * The Member → Membership → Payment → Renewal server paths, end to end.
 *
 * Run: `npm run test:payment-flow`
 *
 * These are money paths, and the environment they were built in has no
 * egress to Supabase — so they are driven against an in-memory stand-in for
 * the PostgREST builder (scripts/lib/fake-supabase.mjs) which enforces the
 * one constraint the code genuinely leans on, `no_overlapping_terms`. What
 * this proves is the logic: what gets written, in what order, what is
 * deliberately NOT written, and that doing it twice does not do it twice.
 * What it cannot prove is the SQL, RLS or the real constraints — that needs
 * a live project.
 */
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";

import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

const { recordPaymentCore: recordPaymentCoreImpl } = await import("@/features/payments/record-payment-core");
const { renewMembershipCore } = await import("@/features/subscriptions/renew-membership-core");
const { getMemberPaymentContext } = await import("@/features/payments/payment-context");
const { materialiseRenewalIntent } = await import("@/features/subscriptions/renewal-intent");

const ORG = "org-1";
const BRANCH = "branch-1";
const MEMBER = "member-1";
const PLAN = "plan-1";
/** Fixed so "today" never depends on when the suite is run. */
const TODAY = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
let paymentRequest = 0;
const recordPaymentCore = (supabase, context, input) => {
  paymentRequest += 1;
  return recordPaymentCoreImpl(supabase, context, {
    idempotencyKey: input.idempotencyKey ?? `00000000-0000-4000-8000-${String(paymentRequest).padStart(12, "0")}`,
    ...input,
  });
};

const ctx = {
  userId: "user-1",
  role: "owner",
  organization: {
    id: ORG,
    name: "Iron Yard",
    default_currency: "INR",
    default_timezone: "Asia/Kolkata",
    grace_period_days: 0,
  },
  currentBranch: { id: BRANCH, name: "Main", timezone: "Asia/Kolkata", gym_id: "gym-1" },
  branches: [{ id: BRANCH, name: "Main" }],
};

function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Monthly renewals keep the calendar expiry date, clamped at month-end.
// Compute the expectation independently of the application's date helper.
function nextCalendarMonth(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

/** A gym with one member, one plan, and optionally one live term. */
function seed({ terms = [], payments = [] } = {}) {
  return createFakeSupabase({
    organizations: [{ id: ORG, name: "Iron Yard" }],
    branches: [{ id: BRANCH, organization_id: ORG, name: "Main", currency: "INR", timezone: "Asia/Kolkata", gym_id: "gym-1" }],
    members: [{ id: MEMBER, organization_id: ORG, branch_id: BRANCH, first_name: "Priya", last_name: "S", phone_e164: "+919876543210", email: null, status: "active", deleted_at: null }],
    membership_plans: [{ id: PLAN, organization_id: ORG, gym_id: "gym-1", name: "Monthly", duration_days: 30, list_price_minor: 280000, currency: "INR", status: "active" }],
    member_subscriptions: terms,
    payments,
  });
}

function liveTerm(start, end, extra = {}) {
  return {
    id: "sub-live",
    organization_id: ORG,
    member_id: MEMBER,
    branch_id: BRANCH,
    plan_id: PLAN,
    plan_name_snapshot: "Monthly",
    start_date: start,
    end_date: end,
    status: "active",
    agreed_price_minor: 280000,
    list_price_minor: 280000,
    currency: "INR",
    deleted_at: null,
    ...extra,
  };
}

const renewalIntent = (overrides = {}) => ({
  planId: PLAN,
  planName: null,
  durationDays: null,
  priceRupees: "2800.00",
  priceOverrideReason: null,
  trainerId: null,
  mode: "chain",
  requestedStartDate: null,
  confirmSupersede: false,
  ...overrides,
});

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

// ── Immediate money: the term is created now ──────────────────────────────

await test("a cash renewal extends the live term instead of destroying it", async () => {
  const end = addDays(TODAY, 23);
  const supabase = seed({ terms: [liveTerm(addDays(TODAY, -6), end)] });

  const result = await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "cash",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent(),
  });

  assert.equal(result.error, null);
  assert.equal(result.membership?.state, "created");
  assert.equal(result.membership?.startDate, addDays(end, 1));
  assert.equal(result.membership?.endDate, nextCalendarMonth(end));

  // The live term is untouched — not cancelled, not shortened.
  const live = supabase.db.tables.member_subscriptions.find((s) => s.id === "sub-live");
  assert.equal(live.status, "active");
  assert.equal(live.end_date, end);

  // The payment points at the new term and carries no leftover intent.
  const payment = supabase.db.tables.payments[0];
  assert.equal(payment.status, "succeeded");
  assert.equal(payment.subscription_id, result.membership.subscriptionId);
  assert.equal(payment.renewal_plan_name, undefined);
  assert.ok(payment.invoice_number, "an immediately-succeeded payment gets an invoice number");
});

await test("three cash renewals stack rather than colliding", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  const ends = [];
  for (let i = 0; i < 3; i += 1) {
    const result = await recordPaymentCore(supabase, ctx, {
      memberId: MEMBER,
      subscriptionId: null,
      amountRupees: "2800.00",
      method: "cash",
      reference: null,
      paidAtDate: TODAY,
      confirmDuplicate: true,
      renewalIntent: renewalIntent(),
    });
    assert.equal(result.error, null, `renewal ${i + 1}: ${result.error}`);
    ends.push(result.membership.endDate);
  }
  assert.equal(supabase.db.tables.member_subscriptions.length, 4);
  const firstExpiry = nextCalendarMonth(addDays(TODAY, 29));
  const secondExpiry = nextCalendarMonth(firstExpiry);
  assert.deepEqual(ends, [firstExpiry, secondExpiry, nextCalendarMonth(secondExpiry)]);
  // Revenue is three separate payments, not one overwritten row.
  assert.equal(supabase.db.tables.payments.length, 3);
  assert.equal(
    supabase.db.tables.payments.reduce((sum, p) => sum + p.amount_minor, 0),
    840000,
  );
});

await test("an expired member's payment starts a fresh term from the payment date", async () => {
  const supabase = seed({ terms: [liveTerm(addDays(TODAY, -90), addDays(TODAY, -61))] });
  const result = await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "cash",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent(),
  });
  assert.equal(result.error, null);
  // Never back-fills the two-month gap.
  assert.equal(result.membership.startDate, TODAY);
  assert.equal(result.membership.endDate, nextCalendarMonth(TODAY));
});

await test("switch-now refuses to cancel a live term unsighted, then does it once confirmed", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  const args = {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "cash",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent({ mode: "now" }),
  };

  const first = await recordPaymentCore(supabase, ctx, args);
  assert.equal(first.error, null);
  assert.equal(first.needsConfirmation?.length, 1);
  assert.equal(first.needsConfirmation[0].planName, "Monthly");
  // Nothing at all was written — not the term, and not the payment.
  assert.equal(supabase.db.tables.payments.length, 0);
  assert.equal(supabase.db.tables.member_subscriptions.length, 1);

  const second = await recordPaymentCore(supabase, ctx, {
    ...args,
    renewalIntent: renewalIntent({ mode: "now", confirmSupersede: true }),
  });
  assert.equal(second.error, null);
  assert.equal(second.membership.startDate, TODAY);
  assert.equal(
    supabase.db.tables.member_subscriptions.find((s) => s.id === "sub-live").status,
    "cancelled",
  );
});

await test("renewing behind a frozen term is refused, and writes nothing", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29), { status: "frozen" })] });
  const result = await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "cash",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent(),
  });
  assert.match(result.error ?? "", /frozen/i);
  assert.equal(supabase.db.tables.payments.length, 0);
  assert.equal(supabase.db.tables.member_subscriptions.length, 1);
});

await test("a failed payment insert removes the term it had just created", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  supabase.db.failNextInsert.payments = { code: "XX000", message: "connection lost" };

  const result = await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "cash",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent(),
  });

  assert.match(result.error ?? "", /connection lost/);
  // The member must not be left holding a membership nobody paid for.
  assert.equal(supabase.db.tables.member_subscriptions.length, 1);
  assert.equal(supabase.db.tables.payments.length, 0);
});

// ── Manual UPI: exactly the same settlement behavior as cash ─────────────

await test("a manual UPI renewal succeeds immediately and creates its term", async () => {
  const end = addDays(TODAY, 10);
  const supabase = seed({ terms: [liveTerm(addDays(TODAY, -19), end)] });
  const result = await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "upi",
    reference: "UPI-123",
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent(),
  });

  assert.equal(result.error, null);
  assert.equal(result.membership.state, "created");
  assert.equal(result.membership.startDate, addDays(end, 1));
  assert.equal(supabase.db.tables.member_subscriptions.length, 2);
  const payment = supabase.db.tables.payments[0];
  assert.equal(payment.status, "succeeded");
  assert.equal(payment.method, "upi");
  assert.equal(payment.reference, "UPI-123");
  assert.equal(payment.subscription_id, result.membership.subscriptionId);
  assert.ok(payment.invoice_number);
});

await test("UPI supports switch-now under the same confirmation rule as cash", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  const result = await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "upi",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent({ mode: "now", confirmSupersede: true }),
  });
  assert.equal(result.error, null);
  assert.equal(result.membership.state, "created");
  assert.equal(supabase.db.tables.payments[0].status, "succeeded");
  assert.equal(supabase.db.tables.member_subscriptions.find((s) => s.id === "sub-live").status, "cancelled");
});

await test("retrying one request id records one payment and one renewal", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  const args = {
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "upi",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent(),
  };
  const first = await recordPaymentCore(supabase, ctx, args);
  const second = await recordPaymentCore(supabase, ctx, args);
  assert.equal(first.error, null);
  assert.equal(second.paymentId, first.paymentId);
  assert.equal(supabase.db.tables.payments.length, 1);
  assert.equal(supabase.db.tables.member_subscriptions.length, 2);
});

// ── Paying towards an existing term, and no membership at all ─────────────

await test("money towards an existing term touches no membership", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  const result = await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: "sub-live",
    amountRupees: "500.00",
    method: "cash",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: null,
  });
  assert.equal(result.error, null);
  assert.equal(result.membership, undefined);
  assert.equal(supabase.db.tables.member_subscriptions.length, 1);
  assert.equal(supabase.db.tables.payments[0].subscription_id, "sub-live");
});

await test("the payment context defaults to the outstanding balance, then to renewing", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });

  const partly = await getMemberPaymentContext(supabase, ctx, MEMBER);
  // Nothing paid yet: the whole price is outstanding.
  assert.equal(partly.currentTerm.paidMinor, 0);
  assert.equal(partly.currentTerm.outstandingMinor, 280000);
  assert.equal(partly.renewal.basis, "extend");
  assert.equal(partly.renewal.startDate, addDays(TODAY, 30));
  assert.equal(partly.renewal.endDateForCurrentPlan, addDays(TODAY, 59));

  // Once it is settled, there is nothing left owing on it.
  await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: "sub-live",
    amountRupees: "2800.00",
    method: "cash",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: null,
  });
  const settled = await getMemberPaymentContext(supabase, ctx, MEMBER);
  assert.equal(settled.currentTerm.paidMinor, 280000);
  assert.equal(settled.currentTerm.outstandingMinor, 0);
});

await test("payment context uses succeeded subscription totals, not visible receipt arithmetic", async () => {
  const oldTerm = liveTerm(addDays(TODAY, -60), addDays(TODAY, -31), {
    id: "sub-old",
    status: "expired",
    agreed_price_minor: 150000,
    list_price_minor: 150000,
  });
  const currentTerm = liveTerm(TODAY, addDays(TODAY, 29));
  const supabase = seed({
    terms: [oldTerm, currentTerm],
    payments: [
      {
        id: "p-a",
        organization_id: ORG,
        branch_id: BRANCH,
        member_id: MEMBER,
        subscription_id: "sub-live",
        amount_minor: 100000,
        status: "succeeded",
      },
      {
        id: "p-b",
        organization_id: ORG,
        branch_id: BRANCH,
        member_id: MEMBER,
        subscription_id: "sub-live",
        amount_minor: 50000,
        status: "succeeded",
      },
      {
        id: "p-refunded",
        organization_id: ORG,
        branch_id: BRANCH,
        member_id: MEMBER,
        subscription_id: "sub-live",
        amount_minor: 40000,
        status: "refunded",
      },
      {
        id: "p-old",
        organization_id: ORG,
        branch_id: BRANCH,
        member_id: MEMBER,
        subscription_id: "sub-old",
        amount_minor: 150000,
        status: "succeeded",
      },
    ],
  });

  const context = await getMemberPaymentContext(supabase, ctx, MEMBER);
  assert.equal(context.currentTerm.paidMinor, 150000);
  assert.equal(context.currentTerm.outstandingMinor, 130000);
  const historical = context.terms.find((term) => term.id === "sub-old");
  assert.equal(historical.paidMinor, 150000);
  assert.equal(historical.outstandingMinor, 0);
});

await test("an unavailable subscription aggregate stays unknown", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  const originalRpc = supabase.rpc.bind(supabase);
  supabase.rpc = (name, args) =>
    name === "subscription_paid_minor"
      ? Promise.resolve({ data: null, error: { message: "aggregate unavailable" } })
      : originalRpc(name, args);

  const context = await getMemberPaymentContext(supabase, ctx, MEMBER);
  assert.equal(context.currentTerm.paidMinor, null);
  assert.equal(context.currentTerm.outstandingMinor, null);
});

await test("a manual UPI renewal is immediately part of membership context", async () => {
  const end = addDays(TODAY, 10);
  const supabase = seed({ terms: [liveTerm(addDays(TODAY, -19), end)] });
  await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "upi",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent(),
  });

  const context = await getMemberPaymentContext(supabase, ctx, MEMBER);
  assert.equal(context.pendingRenewal, null);
  assert.equal(context.terms.length, 2);
  // The next renewal is placed after the term that UPI created immediately.
  assert.equal(context.renewal.startDate, addDays(nextCalendarMonth(end), 1));
});

// ── renewMembershipCore on its own ────────────────────────────────────────

await test("renewMembershipCore never trusts a client-supplied start date while chaining", async () => {
  const end = addDays(TODAY, 20);
  const supabase = seed({ terms: [liveTerm(TODAY, end)] });
  const result = await renewMembershipCore(supabase, ctx, {
    memberId: MEMBER,
    planId: PLAN,
    planName: null,
    durationDays: null,
    priceRupees: "2800.00",
    priceOverrideReason: null,
    trainerId: null,
    mode: "chain",
    // A caller asking to start in the middle of a paid-for term.
    requestedStartDate: TODAY,
    confirmSupersede: true,
  });
  assert.equal(result.error, null);
  assert.equal(result.startDate, addDays(end, 1));
  assert.equal(result.basis, "extend");
});

// ── Audit: switch-now compensation and the renewal amount cap ─────────────

const cashRenewal = (amountRupees, intent = {}) => ({
  memberId: MEMBER,
  subscriptionId: null,
  amountRupees,
  method: "cash",
  reference: null,
  paidAtDate: TODAY,
  confirmDuplicate: true,
  renewalIntent: renewalIntent(intent),
});

await test("a failed payment insert after switch-now puts the cancelled membership back", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  supabase.db.failNextInsert.payments = { code: "XX000", message: "connection lost" };

  const result = await recordPaymentCore(supabase, ctx, cashRenewal("2800.00", { mode: "now", confirmSupersede: true }));

  assert.match(result.error ?? "", /connection lost/);
  // The new term is gone AND the one it displaced is live again: the member
  // is exactly where they started, with no payment recorded.
  assert.equal(supabase.db.tables.payments.length, 0);
  assert.equal(supabase.db.tables.member_subscriptions.length, 1);
  assert.equal(supabase.db.tables.member_subscriptions[0].id, "sub-live");
  assert.equal(supabase.db.tables.member_subscriptions[0].status, "active");
});

await test("a restore only touches a term that is still cancelled", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29), { status: "frozen" })] });
  supabase.db.failNextInsert.payments = { code: "XX000", message: "connection lost" };
  // A frozen term blocks chaining but not switch-now; it must come back frozen, not active.
  const result = await recordPaymentCore(supabase, ctx, cashRenewal("2800.00", { mode: "now", confirmSupersede: true }));
  assert.match(result.error ?? "", /connection lost/);
  assert.equal(supabase.db.tables.member_subscriptions[0].status, "frozen");
});

await test("a renewal cannot collect more than the package price, and writes nothing", async () => {
  const end = addDays(TODAY, 10);
  const supabase = seed({ terms: [liveTerm(addDays(TODAY, -19), end)] });
  const result = await recordPaymentCore(supabase, ctx, cashRenewal("2801.00"));
  assert.match(result.error ?? "", /Only .*2,800.* is payable/);
  assert.equal(supabase.db.tables.payments.length, 0);
  assert.equal(supabase.db.tables.member_subscriptions.length, 1);
});

await test("an over-sized switch-now amount is refused before anything is cancelled", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
  const result = await recordPaymentCore(supabase, ctx, cashRenewal("9000.00", { mode: "now", confirmSupersede: true }));
  assert.match(result.error ?? "", /is payable/);
  assert.equal(supabase.db.tables.member_subscriptions[0].status, "active");
  assert.equal(supabase.db.tables.payments.length, 0);
});

await test("a part payment on a renewal is accepted and buys the whole term", async () => {
  const end = addDays(TODAY, 10);
  const supabase = seed({ terms: [liveTerm(addDays(TODAY, -19), end)] });
  const result = await recordPaymentCore(supabase, ctx, cashRenewal("1000.00"));
  assert.equal(result.error, null);
  assert.equal(result.membership.state, "created");
  assert.equal(supabase.db.tables.payments[0].amount_minor, 100000);
  const created = supabase.db.tables.member_subscriptions.find((t) => t.id === result.membership.subscriptionId);
  assert.equal(created.agreed_price_minor, 280000);
});

await test("a GST plan's ceiling is price + GST, and not a paisa more", async () => {
  const end = addDays(TODAY, 10);
  const build = () => {
    const supabase = seed({ terms: [liveTerm(addDays(TODAY, -19), end)] });
    Object.assign(supabase.db.tables.membership_plans[0], { gst_enabled: true, gst_percent: 18 });
    return supabase;
  };
  // 2800 + 18% = 3304
  const ok = build();
  const accepted = await recordPaymentCore(ok, ctx, cashRenewal("3304.00"));
  assert.equal(accepted.error, null);

  const over = build();
  const refused = await recordPaymentCore(over, ctx, cashRenewal("3304.01"));
  assert.match(refused.error ?? "", /3,304.* is payable/);
  assert.equal(over.db.tables.payments.length, 0);
});

// ── A renewal keeps the member's trainer ─────────────────────────────────
//
// trainer_id is picked once, on the Add-member form; every later term is a new
// row and no renewal path had a trainer to pass, so the assignment used to
// vanish the first time a member renewed.

const TRAINER = "staff-trainer-1";
const TRAINER_2 = "staff-trainer-2";
const trainerRow = (id, overrides = {}) => ({
  id,
  user_id: `u-${id}`,
  first_name: "Coach",
  last_name: id,
  role: "trainer",
  branch_id: BRANCH,
  ...overrides,
});
const withDirectory = (supabase, directory = [trainerRow(TRAINER)]) => {
  supabase.db.rpcResults.org_staff_directory = directory;
  return supabase;
};
const trainerOf = (supabase, id) =>
  supabase.db.tables.member_subscriptions.find((t) => t.id === id)?.trainer_id ?? null;
const renewFor = (supabase, overrides = {}) =>
  renewMembershipCore(supabase, ctx, { memberId: MEMBER, ...renewalIntent(overrides) });
const liveWithTrainer = (trainer, extra = {}) =>
  liveTerm(addDays(TODAY, -6), addDays(TODAY, 23), { trainer_id: trainer, ...extra });

await test("a cash renewal keeps the trainer the member already has", async () => {
  const supabase = withDirectory(seed({ terms: [liveWithTrainer(TRAINER)] }));
  const result = await recordPaymentCore(supabase, ctx, cashRenewal("2800.00"));
  assert.equal(result.error, null);
  assert.equal(trainerOf(supabase, result.membership.subscriptionId), TRAINER);
});

await test("an explicit trainer on the sale wins over the inherited one", async () => {
  const supabase = withDirectory(seed({ terms: [liveWithTrainer(TRAINER)] }), [
    trainerRow(TRAINER),
    trainerRow(TRAINER_2),
  ]);
  const result = await renewFor(supabase, { trainerId: TRAINER_2 });
  assert.equal(result.error, null);
  assert.equal(trainerOf(supabase, result.subscriptionId), TRAINER_2);
});

await test("terms already renewed without a trainer don't bake the loss in: the latest term WITH one is used", async () => {
  // Data already in the wild: term 1 had the trainer, the renewal after it lost it.
  const supabase = withDirectory(
    seed({
      terms: [
        liveTerm(addDays(TODAY, -66), addDays(TODAY, -37), { id: "sub-1", status: "expired", trainer_id: TRAINER }),
        liveTerm(addDays(TODAY, -36), addDays(TODAY, 23), { id: "sub-2", trainer_id: null }),
      ],
    }),
  );
  const result = await renewFor(supabase);
  assert.equal(result.error, null);
  assert.equal(trainerOf(supabase, result.subscriptionId), TRAINER);
});

await test("of several terms with a trainer, the latest one's trainer wins", async () => {
  // Older term listed LAST so insertion order cannot make this pass.
  const supabase = withDirectory(
    seed({
      terms: [
        liveTerm(addDays(TODAY, -36), addDays(TODAY, 23), { id: "sub-2", trainer_id: TRAINER }),
        liveTerm(addDays(TODAY, -66), addDays(TODAY, -37), { id: "sub-1", status: "expired", trainer_id: TRAINER_2 }),
      ],
    }),
    [trainerRow(TRAINER), trainerRow(TRAINER_2)],
  );
  const result = await renewFor(supabase);
  assert.equal(trainerOf(supabase, result.subscriptionId), TRAINER);
});

await test("a trainer re-roled to staff, or moved to another branch, is not carried over", async () => {
  for (const overrides of [{ role: "staff" }, { branch_id: "branch-2" }]) {
    const supabase = withDirectory(seed({ terms: [liveWithTrainer(TRAINER)] }), [trainerRow(TRAINER, overrides)]);
    const result = await renewFor(supabase);
    assert.equal(result.error, null);
    assert.equal(trainerOf(supabase, result.subscriptionId), null, JSON.stringify(overrides));
  }
});

await test("a removed trainer (null after on-delete-set-null) leaves the renewal without one", async () => {
  const supabase = withDirectory(seed({ terms: [liveWithTrainer(null)] }));
  const result = await renewFor(supabase);
  assert.equal(result.error, null);
  assert.equal(trainerOf(supabase, result.subscriptionId), null);
});

await test("a trainer is carried within a group only, never across groups", async () => {
  const supabase = withDirectory(seed({ terms: [liveWithTrainer(TRAINER, { group_id: "group-zumba" })] }));
  const result = await renewFor(supabase);
  assert.equal(result.error, null);
  assert.notEqual(
    supabase.db.tables.member_subscriptions.find((t) => t.id === result.subscriptionId).group_id,
    "group-zumba",
  );
  assert.equal(trainerOf(supabase, result.subscriptionId), null);
});

await test("an unreadable staff directory never blocks the renewal", async () => {
  const supabase = seed({ terms: [liveWithTrainer(TRAINER)] });
  const realRpc = supabase.rpc.bind(supabase);
  supabase.rpc = async (name, args) =>
    name === "org_staff_directory" ? { data: null, error: { message: "directory down" } } : realRpc(name, args);
  const result = await renewFor(supabase);
  assert.equal(result.error, null);
  assert.equal(trainerOf(supabase, result.subscriptionId), null);
});

await test("a gateway renewal that settles later (parked intent) keeps the trainer too", async () => {
  const end = addDays(TODAY, 23);
  const supabase = withDirectory(seed({ terms: [liveWithTrainer(TRAINER, { id: "sub-live" })] }));
  // A pending gateway payment carries the renewal on the row; the term is
  // only created once the gateway confirms the money (materialiseRenewalIntent).
  supabase.db.tables.payments.push({
    id: "pay-parked",
    organization_id: ORG,
    member_id: MEMBER,
    branch_id: BRANCH,
    currency: "INR",
    status: "succeeded",
    subscription_id: null,
    renewal_plan_id: PLAN,
    renewal_plan_name: "Monthly",
    renewal_duration_days: 30,
    renewal_start_date: addDays(end, 1),
    renewal_price_minor: 280000,
    renewal_group_id: null,
  });
  const done = await materialiseRenewalIntent(supabase, {
    organizationId: ORG,
    gymName: "Iron Yard",
    paymentId: "pay-parked",
  });
  assert.equal(done.outcome, "created", JSON.stringify(done));
  const created = supabase.db.tables.member_subscriptions.find((x) => x.id !== "sub-live");
  assert.equal(created.start_date, addDays(end, 1));
  assert.equal(created.trainer_id, TRAINER);
});

// ── Report ────────────────────────────────────────────────────────────────

for (const { name, error } of failures) {
  console.error(`FAIL  ${name}\n      ${error.message}`);
}
console.log(`\n${passed}/${passed + failures.length} payment/renewal flow tests passed`);
process.exit(failures.length === 0 ? 0 : 1);
