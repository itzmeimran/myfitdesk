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

const { recordPaymentCore } = await import("@/features/payments/record-payment-core");
const { materialiseRenewalIntent } = await import("@/features/subscriptions/renewal-intent");
const { renewMembershipCore } = await import("@/features/subscriptions/renew-membership-core");
const { getMemberPaymentContext } = await import("@/features/payments/payment-context");

const ORG = "org-1";
const BRANCH = "branch-1";
const MEMBER = "member-1";
const PLAN = "plan-1";
/** Fixed so "today" never depends on when the suite is run. */
const TODAY = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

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

/** A gym with one member, one plan, and optionally one live term. */
function seed({ terms = [], payments = [] } = {}) {
  return createFakeSupabase({
    organizations: [{ id: ORG, name: "Iron Yard" }],
    branches: [{ id: BRANCH, organization_id: ORG, name: "Main", currency: "INR", timezone: "Asia/Kolkata", gym_id: "gym-1" }],
    members: [{ id: MEMBER, organization_id: ORG, branch_id: BRANCH, first_name: "Priya", last_name: "S", phone_e164: "+919876543210", email: null, deleted_at: null }],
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
  assert.equal(result.membership?.endDate, addDays(end, 30));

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
  assert.equal(ends[0], addDays(TODAY, 59));
  assert.equal(ends[1], addDays(TODAY, 89));
  assert.equal(ends[2], addDays(TODAY, 119));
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
  assert.equal(result.membership.endDate, addDays(TODAY, 29));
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

// ── Pending money: nothing exists until it is confirmed ───────────────────

await test("a pending UPI renewal creates NO term, only an intent", async () => {
  const end = addDays(TODAY, 10);
  const supabase = seed({ terms: [liveTerm(addDays(TODAY, -19), end)] });

  const result = await recordPaymentCore(supabase, ctx, {
    memberId: MEMBER,
    subscriptionId: null,
    amountRupees: "2800.00",
    method: "upi",
    reference: null,
    paidAtDate: TODAY,
    confirmDuplicate: true,
    renewalIntent: renewalIntent(),
  });

  assert.equal(result.error, null);
  assert.equal(result.membership.state, "pending");
  assert.equal(result.membership.subscriptionId, null);
  // Still exactly one term: the live one.
  assert.equal(supabase.db.tables.member_subscriptions.length, 1);

  const payment = supabase.db.tables.payments[0];
  assert.equal(payment.status, "pending_confirmation");
  assert.equal(payment.subscription_id, null);
  assert.equal(payment.renewal_plan_name, "Monthly");
  assert.equal(payment.renewal_duration_days, 30);
  assert.equal(payment.renewal_start_date, addDays(end, 1));
  assert.equal(payment.renewal_price_minor, 280000);
  assert.equal(payment.invoice_number, null, "no invoice number until the money lands");
});

await test("confirming a pending renewal materialises exactly one term and clears the intent", async () => {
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
  const payment = supabase.db.tables.payments[0];

  // What confirmPayment/settleGatewayPayment do first: the status-guarded
  // UPDATE. Only then is the intent materialised.
  payment.status = "succeeded";
  const first = await materialiseRenewalIntent(supabase, {
    organizationId: ORG,
    gymName: "Iron Yard",
    paymentId: payment.id,
    createdBy: ctx.userId,
  });

  assert.equal(first.outcome, "created");
  assert.equal(first.startDate, addDays(end, 1));
  assert.equal(first.endDate, addDays(end, 30));
  assert.equal(supabase.db.tables.member_subscriptions.length, 2);
  assert.equal(payment.subscription_id, first.subscriptionId);
  assert.equal(payment.renewal_plan_name, null, "the intent is cleared as the term is linked");

  // Running it again — a second webhook event, a double click, a retry.
  const second = await materialiseRenewalIntent(supabase, {
    organizationId: ORG,
    gymName: "Iron Yard",
    paymentId: payment.id,
  });
  assert.equal(second.outcome, "already");
  assert.equal(supabase.db.tables.member_subscriptions.length, 2, "still exactly two terms");
});

await test("switch-now is refused for UPI rather than taking money it cannot honour", async () => {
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
  // Parking the intent would book days the live term still holds, and
  // materialising it later would fail — after the transfer was taken.
  assert.match(result.error ?? "", /settles right away/);
  assert.equal(supabase.db.tables.payments.length, 0);
  assert.equal(
    supabase.db.tables.member_subscriptions.find((s) => s.id === "sub-live").status,
    "active",
  );
});

await test("a rejected pending payment materialises nothing at all", async () => {
  const supabase = seed({ terms: [liveTerm(TODAY, addDays(TODAY, 29))] });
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
  const payment = supabase.db.tables.payments[0];

  // What cancelPendingPayment does. It deliberately never calls the
  // materialiser — and the materialiser refuses anyway.
  payment.status = "cancelled";
  const result = await materialiseRenewalIntent(supabase, {
    organizationId: ORG,
    gymName: "Iron Yard",
    paymentId: payment.id,
  });

  assert.equal(result.outcome, "failed");
  assert.equal(supabase.db.tables.member_subscriptions.length, 1);
});

await test("a second pending renewal chains behind the first, not on top of it", async () => {
  const end = addDays(TODAY, 10);
  const supabase = seed({ terms: [liveTerm(addDays(TODAY, -19), end)] });
  const args = {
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
  assert.equal(first.membership.startDate, addDays(end, 1));
  // Without counting the first payment's reservation, both would claim the
  // same days and the second would fail at confirmation — after the money
  // had been taken.
  assert.equal(second.membership.startDate, addDays(end, 31));

  // And both do in fact materialise, in either order.
  for (const payment of supabase.db.tables.payments) {
    payment.status = "succeeded";
    const result = await materialiseRenewalIntent(supabase, {
      organizationId: ORG,
      gymName: "Iron Yard",
      paymentId: payment.id,
    });
    assert.equal(result.outcome, "created");
  }
  assert.equal(supabase.db.tables.member_subscriptions.length, 3);
});

await test("materialising into days something else has taken fails with a human message", async () => {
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
  const payment = supabase.db.tables.payments[0];

  // Someone books those exact days another way while the transfer sits
  // pending — a real conflict, not a race.
  supabase.db.tables.member_subscriptions.push(
    liveTerm(addDays(end, 1), addDays(end, 30), { id: "sub-conflict" }),
  );

  payment.status = "succeeded";
  const result = await materialiseRenewalIntent(supabase, {
    organizationId: ORG,
    gymName: "Iron Yard",
    paymentId: payment.id,
  });
  assert.equal(result.outcome, "failed");
  assert.match(result.message, /already has a membership covering those days/);
  // The money stays recorded and the intent stays visible for a human.
  assert.equal(payment.status, "succeeded");
  assert.equal(payment.renewal_plan_name, "Monthly");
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
  assert.equal(context.pendingRenewal?.planName, "Monthly");
  assert.equal(context.pendingRenewal?.startDate, addDays(end, 1));
  assert.equal(context.pendingRenewal?.endDate, addDays(end, 30));
  // And the next renewal is placed after it.
  assert.equal(context.renewal.startDate, addDays(end, 31));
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

// ── Report ────────────────────────────────────────────────────────────────

for (const { name, error } of failures) {
  console.error(`FAIL  ${name}\n      ${error.message}`);
}
console.log(`\n${passed}/${passed + failures.length} payment/renewal flow tests passed`);
process.exit(failures.length === 0 ? 0 : 1);
