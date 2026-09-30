/**
 * Where a newly-bought membership term lands on a member's timeline.
 *
 * Run: `npm run test:renewal`
 *
 * This is the single rule that decides whether renewing costs a member the
 * days they have already paid for. Before it existed, renewing on the 7th of
 * a month running to the 30th started the new term on the 7th and cancelled
 * the old one — 23 paid days gone, silently. Everything else in the
 * Member → Membership → Payment → Renewal flow is built on top of this
 * function, so it is the thing worth testing hardest, and it is pure (no I/O,
 * no clock, no database), so it can be.
 */
import assert from "node:assert/strict";
import {
  resolveRenewalPlacement,
  chainableTerms,
  termEndDate,
} from "@/core/membership/renewal";
import {
  deriveMemberStatus,
  membershipCoverageEndDate,
  todayIsoInTimeZone,
} from "@/core/membership/status";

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

/** A term row, cut down to what the placement rule actually reads. */
function term(id, start, end, status = "active", deletedAt = null) {
  return { id, status, start_date: start, end_date: end, deleted_at: deletedAt };
}

// ── The core matrix ───────────────────────────────────────────────────────

test("active member renewing mid-term extends, and never starts today", () => {
  const terms = [term("t1", "2026-09-01", "2026-09-30")];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  assert.equal(placement.basis, "extend");
  assert.equal(placement.startDate, "2026-10-01");
  assert.equal(placement.anchor?.id, "t1");
  // The whole point: the 23 unused days of the live term survive.
  assert.equal(termEndDate(placement.startDate, 30, placement.anchor?.endDate), "2026-10-30");
});

test("expired member pays: fresh term from the payment date, never back-filling the gap", () => {
  const terms = [term("t1", "2026-06-01", "2026-06-30")];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  assert.equal(placement.basis, "fresh");
  assert.equal(placement.startDate, "2026-09-07");
  assert.equal(placement.anchor, null);
});

test("a member with no history at all gets a fresh term", () => {
  const placement = resolveRenewalPlacement([], "2026-09-07", "2026-09-07");
  assert.equal(placement.basis, "fresh");
  assert.equal(placement.startDate, "2026-09-07");
});

test("repeated renewals stack Sep → Oct → Nov → Dec instead of colliding", () => {
  let terms = [term("t1", "2026-09-01", "2026-09-30")];
  const starts = [];
  for (let i = 0; i < 3; i += 1) {
    const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
    const end = termEndDate(placement.startDate, 30, placement.anchor?.endDate);
    starts.push(placement.startDate);
    terms = [...terms, term(`r${i}`, placement.startDate, end)];
  }
  // Each month plan chains off the previous end date, so the expiry day
  // stays put (30th) instead of creeping later every renewal.
  assert.deepEqual(starts, ["2026-10-01", "2026-10-31", "2026-12-01"]);
  // No two terms overlap — which is what keeps no_overlapping_terms
  // satisfiable by construction rather than by luck.
  const sorted = [...terms].sort((a, b) => a.start_date.localeCompare(b.start_date));
  for (let i = 1; i < sorted.length; i += 1) {
    assert.ok(sorted[i].start_date > sorted[i - 1].end_date, "terms must not overlap");
  }
});

test("chaining follows the LAST end date, not the current term's", () => {
  // A live term plus a renewal already booked behind it. Chaining off the
  // live one would land straight on top of the booked one.
  const terms = [
    term("live", "2026-09-01", "2026-09-30"),
    term("booked", "2026-10-01", "2026-10-30"),
  ];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  assert.equal(placement.startDate, "2026-10-31");
  assert.equal(placement.anchor?.id, "booked");
});

test("a different plan bought while active is scheduled after, by the same rule", () => {
  const terms = [term("t1", "2026-09-01", "2026-09-30")];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  // 90-day plan instead of the 30-day one: placement is unchanged, only the
  // duration differs. Upgrade, downgrade and switch are all this case.
  assert.equal(placement.startDate, "2026-10-01");
  assert.equal(termEndDate(placement.startDate, 90, placement.anchor?.endDate), "2026-12-30");
});

// ── Boundaries ────────────────────────────────────────────────────────────

test("renewing on the very last day of a term still extends", () => {
  const terms = [term("t1", "2026-09-01", "2026-09-30")];
  const placement = resolveRenewalPlacement(terms, "2026-09-30", "2026-09-30");
  assert.equal(placement.basis, "extend");
  assert.equal(placement.startDate, "2026-10-01");
});

test("paying on the first day after expiry is a fresh term, not an extension", () => {
  const terms = [term("t1", "2026-09-01", "2026-09-30")];
  const placement = resolveRenewalPlacement(terms, "2026-10-01", "2026-10-01");
  assert.equal(placement.basis, "fresh");
  assert.equal(placement.startDate, "2026-10-01");
  // Same day either way here — but for the opposite reason, and with no
  // anchor, which is what a caller has to be able to tell apart.
  assert.equal(placement.anchor, null);
});

test("a frozen anchor is reported as frozen so the caller can refuse to chain", () => {
  const terms = [term("t1", "2026-09-01", "2026-09-30", "frozen")];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  assert.equal(placement.basis, "extend");
  assert.equal(placement.anchor?.frozen, true);
});

test("a gap between a live term and a booked one is left empty, deliberately", () => {
  const terms = [
    term("live", "2026-09-01", "2026-09-30"),
    term("booked", "2026-11-01", "2026-11-30"),
  ];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  // October stays empty. Chaining from the maximum end date is the only
  // placement that cannot violate the exclusion constraint; filling the gap
  // would need to know which of the two the member meant.
  assert.equal(placement.startDate, "2026-12-01");
});

test("cancelled and expired terms are never chained onto", () => {
  const terms = [
    term("cancelled", "2026-09-01", "2026-12-31", "cancelled"),
    term("expired", "2026-09-01", "2026-12-31", "expired"),
  ];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  assert.equal(placement.basis, "fresh");
});

test("a soft-deleted term is never chained onto", () => {
  const terms = [term("t1", "2026-09-01", "2026-09-30", "active", "2026-09-05T00:00:00Z")];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  assert.equal(placement.basis, "fresh");
  assert.equal(chainableTerms(terms, "2026-09-07").length, 0);
});

test("a term that has not started yet still counts as owned time", () => {
  const terms = [term("booked", "2026-10-01", "2026-10-30")];
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-07");
  assert.equal(placement.basis, "extend");
  assert.equal(placement.startDate, "2026-10-31");
});

test("a pending payment's reserved days are chained onto like any other term", () => {
  // What getMemberPaymentContext feeds in: an unconfirmed UPI renewal has no
  // subscription row yet, but the days are spoken for. Without this, two UPI
  // renewals minutes apart would both chain from the same anchor and the
  // second would fail no_overlapping_terms — after the money was taken.
  const terms = [term("live", "2026-09-01", "2026-09-30")];
  const reserved = [term("pending:p1", "2026-10-01", "2026-10-30")];
  const placement = resolveRenewalPlacement([...terms, ...reserved], "2026-09-07", "2026-09-07");
  assert.equal(placement.startDate, "2026-10-31");
});

test("a backdated fresh term starts on the payment date, not today", () => {
  const placement = resolveRenewalPlacement([], "2026-09-07", "2026-09-01");
  assert.equal(placement.startDate, "2026-09-01");
});

test("a requested start date is ignored while chaining", () => {
  const terms = [term("t1", "2026-09-01", "2026-09-30")];
  // An extension cannot begin in the middle of a term already paid for, no
  // matter what the caller asks for.
  const placement = resolveRenewalPlacement(terms, "2026-09-07", "2026-09-03");
  assert.equal(placement.startDate, "2026-10-01");
});

// ── Status after renewal ──────────────────────────────────────────────────

test("a paid continuation clears the current term's expiring status", () => {
  const terms = [
    { ...term("live", "2026-09-01", "2026-09-27"), group_id: "main" },
    { ...term("renewal", "2026-09-28", "2026-10-27"), group_id: "main" },
  ];
  assert.equal(deriveMemberStatus(terms, "2026-09-26"), "Active");
  assert.equal(membershipCoverageEndDate(terms, "2026-09-26"), "2026-10-27");
});

test("an unrenewed term ending tomorrow remains expiring", () => {
  const terms = [{ ...term("live", "2026-09-01", "2026-09-27"), group_id: "main" }];
  assert.equal(deriveMemberStatus(terms, "2026-09-26"), "Expiring");
});

test("a future booking with a gap does not hide the current expiry", () => {
  const terms = [
    { ...term("live", "2026-09-01", "2026-09-27"), group_id: "main" },
    { ...term("later", "2026-10-05", "2026-11-03"), group_id: "main" },
  ];
  assert.equal(deriveMemberStatus(terms, "2026-09-26"), "Expiring");
  assert.equal(membershipCoverageEndDate(terms, "2026-09-26"), "2026-09-27");
});

test("a booking in another plan group does not clear this membership's expiry", () => {
  const terms = [
    { ...term("live", "2026-09-01", "2026-09-27"), group_id: "main" },
    { ...term("zumba", "2026-09-28", "2026-10-27"), group_id: "zumba" },
  ];
  assert.equal(deriveMemberStatus(terms, "2026-09-26"), "Expiring");
});

// ── Term arithmetic ───────────────────────────────────────────────────────

test("month plans are cut-to-cut: pay on the 15th, expires the 15th next month", () => {
  assert.equal(termEndDate("2026-03-15", 30), "2026-04-15");
  assert.equal(termEndDate("2026-09-22", 30), "2026-10-22");
  assert.equal(termEndDate("2026-03-15", 90), "2026-06-15");
  assert.equal(termEndDate("2026-03-15", 180), "2026-09-15");
  assert.equal(termEndDate("2026-03-15", 365), "2027-03-15");
});

test("a month plan clamps to the last day of a shorter month", () => {
  assert.equal(termEndDate("2026-01-31", 30), "2026-02-28");
  assert.equal(termEndDate("2028-01-31", 30), "2028-02-29"); // leap year
  assert.equal(termEndDate("2026-11-30", 90), "2027-02-28");
});

test("non-month plans still run their day count INCLUDING the start date", () => {
  assert.equal(termEndDate("2026-09-01", 7), "2026-09-07");
  assert.equal(termEndDate("2026-09-01", 1), "2026-09-01");
  assert.equal(termEndDate("2026-09-01", 45), "2026-10-15");
});

test("a month plan chained behind a term keeps the same expiry day (no drift)", () => {
  // Bought 15 Mar → 15 Apr. The renewal starts 16 Apr and must end 15 May.
  assert.equal(termEndDate("2026-04-16", 30, "2026-04-15"), "2026-05-15");
  // A previous end that isn't directly behind the start is ignored.
  assert.equal(termEndDate("2026-06-01", 30, "2026-04-15"), "2026-07-01");
});

test("term arithmetic crosses a leap day correctly", () => {
  assert.equal(termEndDate("2028-02-01", 30), "2028-03-01");
  assert.equal(termEndDate("2026-02-01", 30), "2026-03-01");
  assert.equal(termEndDate("2028-02-20", 10), "2028-02-29");
});

test("chaining across a year boundary", () => {
  const terms = [term("t1", "2026-12-01", "2026-12-31")];
  const placement = resolveRenewalPlacement(terms, "2026-12-20", "2026-12-20");
  assert.equal(placement.startDate, "2027-01-01");
  assert.equal(termEndDate(placement.startDate, 31), "2027-01-31");
});

// ── The 00:30 IST day-rollover ────────────────────────────────────────────

test("'today' is the gym's own date, not UTC's — the 00:30 IST trap", () => {
  // 2026-09-07T19:30:00Z is 2026-09-08 01:00 in Asia/Kolkata. Deriving
  // today from the UTC date would answer for the 7th, so a term ending on
  // the 7th would still look chainable at 1am on the 8th.
  const instant = new Date("2026-09-07T19:30:00.000Z");
  const originalNow = Date.now;
  Date.now = () => instant.getTime();
  try {
    const realDate = Date;
    // todayIsoInTimeZone formats `new Date()`, so pin that too.
    globalThis.Date = class extends realDate {
      constructor(...args) {
        return args.length ? new realDate(...args) : new realDate(instant);
      }
      static now() {
        return instant.getTime();
      }
    };
    const todayKolkata = todayIsoInTimeZone("Asia/Kolkata");
    const todayUtc = todayIsoInTimeZone("UTC");
    globalThis.Date = realDate;

    assert.equal(todayKolkata, "2026-09-08");
    assert.equal(todayUtc, "2026-09-07");

    const terms = [term("t1", "2026-08-09", "2026-09-07")];
    // In the gym's own terms the membership ran out yesterday: fresh term.
    assert.equal(resolveRenewalPlacement(terms, todayKolkata, todayKolkata).basis, "fresh");
    // Answering in UTC would have extended it instead — the exact bug.
    assert.equal(resolveRenewalPlacement(terms, todayUtc, todayUtc).basis, "extend");
  } finally {
    Date.now = originalNow;
  }
});

// ── Report ────────────────────────────────────────────────────────────────

for (const { name, error } of failures) {
  console.error(`FAIL  ${name}\n      ${error.message}`);
}
console.log(`\n${passed}/${passed + failures.length} renewal-placement tests passed`);
process.exit(failures.length === 0 ? 0 : 1);
