/**
 * What the Edit payment form tells the person correcting a payment about the
 * membership period behind it. Run: `npm run test:edit-impact`
 */
import assert from "node:assert/strict";
import { checkPeriodDates, editEffectNotes, parseAmountMinor, periodBalance } from "@/features/payments/edit-impact-logic";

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

const money = (minor) => `₹${(minor / 100).toFixed(2)}`;
const date = (iso) => iso;
const term = { planName: "Monthly", agreedPriceMinor: 100000, startDate: "2026-10-01", endDate: "2026-10-30" };
const notesFor = (over) =>
  editEffectNotes({
    term,
    otherPaidMinor: 0,
    currentAmountMinor: 100000,
    newAmountMinor: 100000,
    paidDateChanged: false,
    formatMoney: money,
    formatDate: date,
    ...over,
  });

test("periodBalance adds the other payments to the corrected amount", () => {
  assert.deepEqual(periodBalance({ agreedPriceMinor: 100000, otherPaidMinor: 40000, amountMinor: 30000 }), {
    paidMinor: 70000,
    dueMinor: 30000,
    overMinor: 0,
  });
  assert.deepEqual(periodBalance({ agreedPriceMinor: 100000, otherPaidMinor: 40000, amountMinor: 70000 }), {
    paidMinor: 110000,
    dueMinor: 0,
    overMinor: 10000,
  });
});

test("parseAmountMinor accepts rupees and rejects everything else", () => {
  assert.equal(parseAmountMinor("1,000.50"), 100050);
  assert.equal(parseAmountMinor("999"), 99900);
  for (const bad of ["", "0", "-5", "abc", "1.234", "1e3"]) assert.equal(parseAmountMinor(bad), null, bad);
});

test("an unchanged, fully paid payment says the period is paid in full", () => {
  const [note] = notesFor({});
  assert.equal(note.tone, "info");
  assert.match(note.text, /paid in full/);
});

test("lowering the amount warns that the membership keeps running with a balance due", () => {
  const [note] = notesFor({ newAmountMinor: 60000 });
  assert.equal(note.tone, "warn");
  assert.match(note.text, /₹400\.00 due/);
  assert.match(note.text, /not shortened or cancelled/);
});

test("an amount above the membership price is called out", () => {
  const [note] = notesFor({ newAmountMinor: 120000 });
  assert.equal(note.tone, "warn");
  assert.match(note.text, /₹200\.00 more than Monthly costs/);
});

test("other payments on the period count towards the balance", () => {
  const [note] = notesFor({ otherPaidMinor: 40000, currentAmountMinor: 60000, newAmountMinor: 60000 });
  assert.match(note.text, /paid in full/);
  const [lowered] = notesFor({ otherPaidMinor: 40000, currentAmountMinor: 60000, newAmountMinor: 20000 });
  assert.match(lowered.text, /₹400\.00 due/);
});

test("changing the date says it does not move the period", () => {
  const notes = notesFor({ paidDateChanged: true });
  const dateNote = notes.find((n) => /payment date/.test(n.text));
  assert.ok(dateNote);
  assert.match(dateNote.text, /2026-10-01 – 2026-10-30/);
});

test("no period, no notes; a blank amount only drops the amount note", () => {
  assert.deepEqual(notesFor({ term: null, paidDateChanged: true }), []);
  assert.equal(notesFor({ newAmountMinor: null }).length, 0);
  assert.equal(notesFor({ newAmountMinor: null, paidDateChanged: true }).length, 1);
});

test("checkPeriodDates mirrors the server's rules", () => {
  const limits = { min: 1, max: 3650 };
  assert.deepEqual(checkPeriodDates("2026-10-01", "2026-10-30", limits), { error: null, days: 30 });
  assert.deepEqual(checkPeriodDates("2026-10-01", "2026-10-01", limits), { error: null, days: 1 });
  assert.match(checkPeriodDates("2026-10-10", "2026-10-01", limits).error, /before the start/);
  assert.match(checkPeriodDates("", "2026-10-01", limits).error, /both/);
  assert.match(checkPeriodDates("2020-01-01", "2035-01-01", limits).error, /1 to 3650/);
});

if (failures.length > 0) {
  for (const { name, error } of failures) console.error(`\n✗ ${name}\n  ${error.message}`);
  console.error(`\n${passed}/${passed + failures.length} edit-impact tests passed`);
  process.exit(1);
}
console.log(`\n${passed}/${passed} edit-impact tests passed`);
