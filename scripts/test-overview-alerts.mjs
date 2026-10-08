/**
 * Overview's "Needs attention" strip, and the two stock predicates behind it.
 *
 * Run: `npm run test:overview-alerts`
 *
 * Why this is worth a suite rather than a read-through: every branch here is
 * invisible to `tsc`, `eslint` and `next build`, and each one gets a gym
 * owner's day wrong in a different way if it is off.
 *
 *  * A staff member must never be handed an aggregate money figure. The
 *    pending-payments row is composed from a count the *page* fetched, so
 *    unlike every other alert its gate lives here rather than in a query —
 *    the exact shape of P0.2, where a UI-only gate let a staff session read
 *    all 14 payments.
 *  * A gym that has never connected WhatsApp has a zero credit balance
 *    forever. Alerting on the balance alone would pin a permanent, unfixable
 *    warning to the landing screen of every gym that does not use WhatsApp.
 *  * Already-expired stock is a write-off, not a "sell it before it goes"
 *    prompt, and an overdue lead follow-up is more urgent than a due one,
 *    not less — both are off-by-one-day rules with opposite answers.
 *
 * `buildOverviewAlerts` is pure and the predicates take plain objects, so
 * all of it runs with no database, no clock and no browser.
 */
import assert from "node:assert/strict";
import { buildOverviewAlerts, EMPTY_ALERT_DATA, LOW_WHATSAPP_CREDIT_THRESHOLD } from "@/features/dashboard/alerts";
import { isLowStock, isExpiringSoon, STOCK_EXPIRY_HORIZON_DAYS } from "@/features/inventory/status";
import { visibleNotifications, canSeeNotification } from "@/features/notifications/visibility";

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

const BRANCH = "?branch=b-1";

/** Alert rows for `data`, as an owner unless told otherwise. */
function rows(data = {}, { role = "owner", pendingPaymentsCount = 0 } = {}) {
  return buildOverviewAlerts(
    { ...EMPTY_ALERT_DATA, ...data },
    { role, branchSuffix: BRANCH, pendingPaymentsCount },
  );
}

function ids(...args) {
  return rows(...args).map((a) => a.id);
}

function row(id, ...args) {
  const found = rows(...args).find((a) => a.id === id);
  assert.ok(found, `expected an alert with id "${id}"`);
  return found;
}

// ── Silence when all is well ─────────────────────────────────────────────

test("a healthy gym gets no alerts at all", () => {
  assert.deepEqual(rows(), []);
});

test("a healthy gym gets none even with a connected WhatsApp and credits in hand", () => {
  assert.deepEqual(rows({ whatsappConnected: true, whatsappCredits: 5000 }), []);
});

// ── Pending payments: the one row gated on role here, not in a query ──────

test("an owner is told about payments awaiting confirmation", () => {
  const a = row("pending-payments", {}, { pendingPaymentsCount: 3 });
  assert.equal(a.tone, "urgent");
  assert.equal(a.count, 3);
  assert.equal(a.label, "payments awaiting confirmation");
  // P3.3: straight to the filtered dues view, not the full history.
  assert.equal(a.href, `/dashboard/payments${BRANCH}&dues=1`);
});

test("one pending payment reads in the singular", () => {
  assert.equal(row("pending-payments", {}, { pendingPaymentsCount: 1 }).label, "payment awaiting confirmation");
});

test("a label never repeats the count, which is rendered beside it", () => {
  // The strip renders `count` as its own leading figure and the label
  // continues the sentence from there ("4" + "products low on stock"), so a
  // label carrying the number too would read "4 4 products low on stock".
  const all = rows(
    { lowStock: 4, expiringStock: 4, leadFollowUps: 4, whatsappConnected: true, whatsappCredits: 4 },
    { pendingPaymentsCount: 4 },
  );
  for (const a of all) {
    assert.ok(!/\d/.test(a.label) || a.id === "expiring-stock", `${a.id} label should not carry a count: ${a.label}`);
  }
  // The one legitimate digit in a label is the fixed 30-day stock horizon.
  assert.equal(rows({ expiringStock: 4 })[0].label, "products expire within 30 days");
});

test("staff are NOT shown the pending-payments count even when one is passed in", () => {
  // Aggregate money is owner-only (P0.2). A staff session must get nothing
  // here regardless of what the caller hands over.
  assert.deepEqual(ids({}, { role: "staff", pendingPaymentsCount: 9 }), []);
});

test("trainers are NOT shown the pending-payments count either", () => {
  assert.deepEqual(ids({}, { role: "trainer", pendingPaymentsCount: 9 }), []);
});

test("zero pending payments produces no row rather than a '0 awaiting' one", () => {
  assert.deepEqual(ids({}, { pendingPaymentsCount: 0 }), []);
});

// ── WhatsApp credits ─────────────────────────────────────────────────────

test("a gym that never connected WhatsApp is never nagged about its zero balance", () => {
  // The whole point of gating on the integration: this gym's balance is 0
  // permanently and there is nothing it should do about it.
  assert.deepEqual(ids({ whatsappConnected: false, whatsappCredits: 0 }), []);
});

test("a managed sender does not nag a new gym with no credit activity", () => {
  assert.deepEqual(ids({ whatsappConnected: true, whatsappCredits: 0 }), []);
});

test("low credits use a brief reminder instead of a persistent alert", () => {
  assert.deepEqual(ids({
    whatsappConnected: true,
    whatsappCredits: LOW_WHATSAPP_CREDIT_THRESHOLD,
  }), []);
});

test("one credit above the threshold produces no row", () => {
  assert.deepEqual(
    ids({ whatsappConnected: true, whatsappCredits: LOW_WHATSAPP_CREDIT_THRESHOLD + 1 }),
    [],
  );
});

test("previous credit users don't get a permanent zero-balance warning", () => {
  for (const whatsappConnected of [true, false]) {
    assert.deepEqual(ids({ whatsappConnected, whatsappCredits: 0, whatsappPurchasedTotal: 500, whatsappUsedTotal: 500 }), []);
  }
});

test("a positive balance still warns when sending needs setup", () => {
  const a = row("whatsapp-credits-stranded", { whatsappConnected: false, whatsappCredits: 135 });
  assert.equal(a.tone, "urgent");
  assert.match(a.detail, /135 credits remaining/);
  assert.equal(a.href, "/dashboard/whatsapp");
});

test("WhatsApp alerts do not reach staff — the integration is owner-only", () => {
  // getOverviewAlertData never populates these for staff; this asserts the
  // composition agrees, so a future caller cannot leak them by passing data.
  const got = ids({ whatsappConnected: true, whatsappCredits: 0 }, { role: "staff" });
  assert.deepEqual(got, []);
});

// ── Stock and leads ──────────────────────────────────────────────────────

test("low stock counts and pluralises", () => {
  assert.equal(row("low-stock", { lowStock: 1 }).label, "product low on stock");
  assert.equal(row("low-stock", { lowStock: 4 }).label, "products low on stock");
  assert.equal(row("low-stock", { lowStock: 4 }).count, 4);
  assert.equal(row("low-stock", { lowStock: 4 }).href, `/dashboard/inventory${BRANCH}&filter=attention`);
});

test("expired stock alerts link to write-offs and reach staff", () => {
  const alert = row("expired-stock", { expiredStock: 2 });
  assert.equal(alert.count, 2);
  assert.equal(alert.href, `/dashboard/inventory${BRANCH}&filter=expired`);
  assert.match(alert.detail, /Excluded from sales/);
  assert.ok(ids({ expiredStock: 2 }, { role: "staff" }).includes("expired-stock"));
});

test("expiring stock pluralises its verb, not just its noun", () => {
  assert.equal(row("expiring-stock", { expiringStock: 1 }).label, "product expires within 30 days");
  assert.equal(row("expiring-stock", { expiringStock: 3 }).label, "products expire within 30 days");
  assert.equal(row("expiring-stock", { expiringStock: 3 }).count, 3);
});

test("lead follow-ups pluralise their verb too", () => {
  assert.equal(row("lead-follow-ups", { leadFollowUps: 1 }).label, "lead needs a follow-up");
  assert.equal(row("lead-follow-ups", { leadFollowUps: 6 }).label, "leads need a follow-up");
  assert.equal(row("lead-follow-ups", { leadFollowUps: 6 }).count, 6);
  assert.equal(row("lead-follow-ups", { leadFollowUps: 6 }).href, `/dashboard/leads${BRANCH}&status=due_follow_up`);
});

test("stock and lead alerts DO reach staff — both sources are owner-or-staff", () => {
  const got = ids({ lowStock: 1, expiringStock: 1, leadFollowUps: 1 }, { role: "staff" });
  assert.deepEqual(got, ["low-stock", "expiring-stock", "lead-follow-ups"]);
});

// ── Ordering and completeness ────────────────────────────────────────────

test("rows are ordered by what it costs to ignore them", () => {
  const got = ids(
    {
      lowStock: 2,
      expiringStock: 2,
      leadFollowUps: 2,
      whatsappConnected: true,
      whatsappCredits: 0,
    },
    { pendingPaymentsCount: 2 },
  );
  assert.deepEqual(got, [
    "pending-payments",
    "low-stock",
    "expiring-stock",
    "lead-follow-ups",
  ]);
});

test("every row carries a label, a detail, an href and the branch scope", () => {
  const all = rows(
    { lowStock: 1, expiringStock: 1, leadFollowUps: 1, whatsappConnected: true, whatsappCredits: 2 },
    { pendingPaymentsCount: 1 },
  );
  assert.equal(all.length, 4);
  for (const a of all) {
    assert.ok(a.label.length > 0, `${a.id} has a label`);
    assert.ok(a.detail.length > 0, `${a.id} has a detail`);
    assert.ok(a.href.startsWith("/dashboard/"), `${a.id} links somewhere real`);
    assert.ok(["urgent", "attention"].includes(a.tone), `${a.id} has a known tone`);
  }
  // Branch-scoped screens carry ?branch=; /dashboard/whatsapp is org-level
  // and correctly does not.
  for (const a of all.filter((x) => x.id !== "whatsapp-credits-low")) {
    assert.ok(a.href.includes("branch="), `${a.id} keeps the branch scope`);
  }
});

test("ids are unique, so React keys cannot collide", () => {
  const got = ids(
    { lowStock: 1, expiringStock: 1, leadFollowUps: 1, whatsappConnected: true, whatsappCredits: 1 },
    { pendingPaymentsCount: 1 },
  );
  assert.equal(new Set(got).size, got.length);
});

// ── The stock predicates ─────────────────────────────────────────────────

test("stock at the reorder level counts as low — the boundary is inclusive", () => {
  assert.equal(isLowStock({ current_stock: 5, low_stock_threshold: 5 }), true, "at the level");
  assert.equal(isLowStock({ current_stock: 4, low_stock_threshold: 5 }), true, "below the level");
  assert.equal(isLowStock({ current_stock: 6, low_stock_threshold: 5 }), false, "above the level");
});

test("out of stock is low", () => {
  assert.equal(isLowStock({ current_stock: 0, low_stock_threshold: 3 }), true);
});

test("a zero threshold means only actually-out-of-stock counts", () => {
  assert.equal(isLowStock({ current_stock: 0, low_stock_threshold: 0 }), true);
  assert.equal(isLowStock({ current_stock: 1, low_stock_threshold: 0 }), false);
});

test("the expiry horizon is 30 days and both its ends are inclusive", () => {
  assert.equal(STOCK_EXPIRY_HORIZON_DAYS, 30);
  const today = "2026-09-14";
  const horizon = "2026-10-14";
  assert.equal(isExpiringSoon({ expiry_date: today }, today, horizon), true, "expires today");
  assert.equal(isExpiringSoon({ expiry_date: horizon }, today, horizon), true, "expires on the horizon");
  assert.equal(isExpiringSoon({ expiry_date: "2026-09-30" }, today, horizon), true, "mid-window");
});

test("already-expired stock is NOT reported as expiring soon", () => {
  // It is a write-off, not a sell-it-now prompt, and the Inventory screen
  // reports it separately. Counting it here would make the alert
  // un-clearable: no amount of selling moves a date that has passed.
  const today = "2026-09-14";
  const horizon = "2026-10-14";
  assert.equal(isExpiringSoon({ expiry_date: "2026-09-13" }, today, horizon), false, "yesterday");
  assert.equal(isExpiringSoon({ expiry_date: "2025-01-01" }, today, horizon), false, "long gone");
});

test("stock expiring beyond the horizon is not reported yet", () => {
  assert.equal(isExpiringSoon({ expiry_date: "2026-10-15" }, "2026-09-14", "2026-10-14"), false);
  assert.equal(isExpiringSoon({ expiry_date: "2027-06-01" }, "2026-09-14", "2026-10-14"), false);
});

test("a product with no expiry date is never reported as expiring", () => {
  assert.equal(isExpiringSoon({ expiry_date: null }, "2026-09-14", "2026-10-14"), false);
});

// ── Activity-feed visibility ─────────────────────────────────────────────
//
// Mirrors `notifications_select` as narrowed by migration 0071. The two are
// the same rule in two places (RLS enforces it, this filter covers a
// deployment where 0071 isn't applied yet and keeps the live toast honest),
// so these cases are written to read as that rule's truth table.

const OWNER_ID = "u-owner";
const STAFF_A_ID = "u-staff-a";
const STAFF_B_ID = "u-staff-b";
const TRAINER_ID = "u-trainer";

const owner = { role: "owner", userId: OWNER_ID };
const staffA = { role: "staff", userId: STAFF_A_ID };
const staffB = { role: "staff", userId: STAFF_B_ID };
const trainer = { role: "trainer", userId: TRAINER_ID };

const ACTIVITY = [
  { id: "n1", type: "member_added", created_by: OWNER_ID },
  { id: "n2", type: "payment_received", created_by: OWNER_ID },
  { id: "n3", type: "plan_changed", created_by: STAFF_A_ID },
  { id: "n4", type: "payment_refunded", created_by: STAFF_A_ID },
  { id: "n5", type: "branch_added", created_by: OWNER_ID },
  { id: "n6", type: "member_transferred", created_by: STAFF_A_ID },
  { id: "n7", type: "csv_import_completed", created_by: STAFF_A_ID },
  { id: "n8", type: "payment_received", created_by: STAFF_A_ID },
  // A gateway settlement: no signed-in user wrote it.
  { id: "n9", type: "payment_received", created_by: null },
];

const NON_MONEY = ["n1", "n3", "n5", "n6", "n7"];

test("an owner sees every kind of activity", () => {
  assert.deepEqual(
    visibleNotifications(ACTIVITY, owner).map((n) => n.id),
    ACTIVITY.map((n) => n.id),
  );
});

test("staff see the payment activity they recorded — that is their own till", () => {
  const got = visibleNotifications(ACTIVITY, staffA).map((n) => n.id);
  assert.ok(got.includes("n4"), "staff see a refund they recorded");
  assert.ok(got.includes("n8"), "staff see a payment they recorded");
});

test("staff do NOT see a colleague's payment activity", () => {
  // 0025 gives staff only the payments they recorded, precisely so they keep
  // their own till and not gym-wide takings. A shared feed of every
  // `payment_received` would hand that aggregate straight back, one line at
  // a time.
  const got = visibleNotifications(ACTIVITY, staffA).map((n) => n.id);
  assert.ok(!got.includes("n2"), "n2 was recorded by the owner");
  assert.deepEqual(got, ["n1", "n3", "n4", "n5", "n6", "n7", "n8"]);
});

test("another staff member sees none of the first one's money lines", () => {
  assert.deepEqual(visibleNotifications(ACTIVITY, staffB).map((n) => n.id), NON_MONEY);
});

test("a gateway settlement (created_by null) is owner-only", () => {
  // Nobody's till, so it belongs to the owner alone — and `?? null` must not
  // accidentally match a viewer whose id is somehow absent either.
  assert.equal(canSeeNotification({ type: "payment_received", created_by: null }, owner), true);
  assert.equal(canSeeNotification({ type: "payment_received", created_by: null }, staffA), false);
  assert.equal(canSeeNotification({ type: "payment_received" }, staffA), false);
  assert.equal(canSeeNotification({ type: "payment_received", created_by: null }, trainer), false);
});

test("a trainer is shown NO payment activity, whoever recorded it", () => {
  // The description of a payment notification is the amount and nothing
  // else, so an unfiltered feed is a running log of the gym's takings —
  // exactly what P0.2 removed from a trainer's reach everywhere else.
  const got = visibleNotifications(ACTIVITY, trainer).map((n) => n.id);
  assert.deepEqual(got, NON_MONEY);
  for (const id of ["n2", "n4", "n8", "n9"]) assert.ok(!got.includes(id), `${id} hidden`);
});

test("a trainer still sees the non-money activity", () => {
  assert.equal(visibleNotifications(ACTIVITY, trainer).length, 5);
});

test("plan_changed carries an amount and stays visible anyway", () => {
  // Deliberate: a trainer already has branch-scoped read on
  // member_subscriptions, which carries price_minor outright (0005), so
  // hiding a membership price here would cost UX for no security gain.
  assert.equal(canSeeNotification({ type: "plan_changed", created_by: OWNER_ID }, trainer), true);
});

test("the type gate is explicit per type, not a default-allow guess", () => {
  assert.equal(canSeeNotification({ type: "payment_received", created_by: OWNER_ID }, trainer), false);
  assert.equal(canSeeNotification({ type: "payment_refunded", created_by: OWNER_ID }, trainer), false);
  // Edit / void carry the amount too — the same money-line rule applies:
  // owner sees them, the staff member who did it sees their own, nobody else.
  assert.equal(canSeeNotification({ type: "payment_edited", created_by: OWNER_ID }, trainer), false);
  assert.equal(canSeeNotification({ type: "payment_voided", created_by: OWNER_ID }, trainer), false);
  assert.equal(canSeeNotification({ type: "payment_voided", created_by: STAFF_A_ID }, staffB), false);
  assert.equal(canSeeNotification({ type: "payment_voided", created_by: STAFF_A_ID }, staffA), true);
  assert.equal(canSeeNotification({ type: "payment_voided", created_by: STAFF_A_ID }, owner), true);
  assert.equal(canSeeNotification({ type: "member_added", created_by: OWNER_ID }, trainer), true);
  // An unrecognised type (added later, non-money) stays visible rather than
  // silently vanishing from every feed.
  assert.equal(canSeeNotification({ type: "some_future_type", created_by: OWNER_ID }, trainer), true);
});

test("the whole rule, as one truth table", () => {
  // Written out so a future change to either half — this filter or the
  // policy in 0071 — has to disagree with something explicit.
  const cases = [
    // [viewer, created_by, payment row visible?]
    [owner, OWNER_ID, true],
    [owner, STAFF_A_ID, true],
    [owner, null, true],
    [staffA, STAFF_A_ID, true],
    [staffA, STAFF_B_ID, false],
    [staffA, OWNER_ID, false],
    [staffA, null, false],
    [trainer, TRAINER_ID, false],
    [trainer, OWNER_ID, false],
    [trainer, null, false],
  ];
  for (const [viewer, createdBy, expected] of cases) {
    assert.equal(
      canSeeNotification({ type: "payment_received", created_by: createdBy }, viewer),
      expected,
      `${viewer.role} / created_by ${createdBy ?? "null"}`,
    );
    // Every viewer sees every non-money row regardless of who wrote it.
    assert.equal(
      canSeeNotification({ type: "member_added", created_by: createdBy }, viewer),
      true,
      `${viewer.role} should still see member_added`,
    );
  }
});

test("filtering preserves order, so 'most recent five' stays most recent", () => {
  const got = visibleNotifications(ACTIVITY, trainer).map((n) => n.id);
  assert.deepEqual(got, [...got].sort((a, b) => a.localeCompare(b)));
});

// ── Report ───────────────────────────────────────────────────────────────

if (failures.length > 0) {
  for (const { name, error } of failures) {
    console.error(`\n✗ ${name}\n  ${error.message}`);
  }
  console.error(`\n${passed}/${passed + failures.length} overview-alert tests passed`);
  process.exit(1);
}
console.log(`\n${passed}/${passed} overview-alert tests passed`);
