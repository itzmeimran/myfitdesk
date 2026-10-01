/**
 * Membership dues on the Payments screen.
 *
 * Run: `npm run test:membership-dues`
 *
 * The bug this exists for: two members were sold a ₹1,000 membership with
 * "Pay later", so they owed money but had no payment row anywhere — the
 * Payments screen only ever looked at payments, and showed nothing. These rules
 * decide who is "due"; they are pure so they run with no database.
 */
import assert from "node:assert/strict";
import { buildMembershipDues, dueMinorFor, dueTiming } from "@/features/payments/membership-dues-calc";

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

const cand = (id, over = {}) => ({
  subscriptionId: id,
  memberId: `m-${id}`,
  memberName: `Member ${id}`,
  memberPhone: null,
  planName: "Monthly",
  startDate: "2026-10-01",
  endDate: "2026-11-01",
  status: "active",
  agreedPriceMinor: 100000,
  currency: "INR",
  ...over,
});

test("a membership with no payment at all is due in full", () => {
  const rows = buildMembershipDues([cand("a")], new Map());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].paidMinor, 0);
  assert.equal(rows[0].dueMinor, 100000);
});

test("a part-payment leaves only the balance due", () => {
  const rows = buildMembershipDues([cand("a")], new Map([["a", 40000]]));
  assert.equal(rows[0].dueMinor, 60000);
  assert.equal(rows[0].paidMinor, 40000);
});

test("a fully paid membership is not listed", () => {
  assert.equal(buildMembershipDues([cand("a")], new Map([["a", 100000]])).length, 0);
});

test("an overpaid membership is not listed and never goes negative", () => {
  assert.equal(buildMembershipDues([cand("a")], new Map([["a", 150000]])).length, 0);
  assert.equal(dueMinorFor(100000, 150000), 0);
});

test("only the memberships that owe are returned", () => {
  const rows = buildMembershipDues(
    [cand("a"), cand("b"), cand("c")],
    new Map([
      ["a", 100000],
      ["c", 25000],
    ]),
  );
  assert.deepEqual(
    rows.map((r) => r.subscriptionId).sort(),
    ["b", "c"],
  );
});

test("most overdue (earliest start) comes first; a larger balance breaks a tie", () => {
  const rows = buildMembershipDues(
    [
      cand("late", { startDate: "2026-10-20" }),
      cand("early-small", { startDate: "2026-09-01", agreedPriceMinor: 50000 }),
      cand("early-big", { startDate: "2026-09-01", agreedPriceMinor: 90000 }),
    ],
    new Map(),
  );
  assert.deepEqual(
    rows.map((r) => r.subscriptionId),
    ["early-big", "early-small", "late"],
  );
});

test("the same input always sorts the same way", () => {
  const input = [cand("b"), cand("a")];
  assert.deepEqual(
    buildMembershipDues(input, new Map()).map((r) => r.subscriptionId),
    buildMembershipDues([...input].reverse(), new Map()).map((r) => r.subscriptionId),
  );
});

test("a membership that has started is overdue; one booked for later is upcoming", () => {
  assert.equal(dueTiming("2026-10-01", "2026-10-01"), "overdue");
  assert.equal(dueTiming("2026-09-20", "2026-10-01"), "overdue");
  assert.equal(dueTiming("2026-10-02", "2026-10-01"), "upcoming");
});

test("nothing in, nothing out", () => {
  assert.deepEqual(buildMembershipDues([], new Map()), []);
});

if (failures.length > 0) {
  for (const f of failures) console.error(`FAIL  ${f.name}\n      ${f.error.message}`);
  console.error(`\n${passed} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`membership dues: ${passed}/${passed} passed`);
