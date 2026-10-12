/**
 * The rules behind the Add Payment form: validation, per-method reference
 * fields, the balance maths, what a "Switch immediately" would burn, and the
 * button / summary wording.
 *
 * Run: `npm run test:payment-form`
 *
 * Why a suite: every rule here decides whether real money is recorded, and all
 * of it is invisible to `tsc`, `eslint` and `next build`.
 */
import assert from "node:assert/strict";
import {
  balanceAfter,
  buildPaymentSummary,
  ctaLabel,
  defaultPaymentTarget,
  daysLabel,
  parseAmountMinor,
  referenceSpec,
  termsEndedBySwitch,
  totalUnusedDays,
  unusedDays,
  validatePaymentForm,
} from "@/features/payments/payment-form-logic";

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
}

const TODAY = "2026-10-06";

/** A valid renewal submission, which each test then breaks one way. */
function valid(overrides = {}) {
  return {
    target: "renew",
    method: "cash",
    amountText: "19999",
    payableMinor: 1999900,
    paidAtDate: TODAY,
    todayIso: TODAY,
    reference: "",
    subscriptionId: "",
    planId: "plan-1",
    isCustom: false,
    customName: "",
    customDays: "",
    customPrice: "",
    ...overrides,
  };
}

console.log("reference field per method");

test("cash shows no reference field at all", () => {
  assert.equal(referenceSpec("cash").show, false);
});
test("UPI asks for the UTR and requires it", () => {
  const s = referenceSpec("upi");
  assert.equal(s.show, true);
  assert.equal(s.required, true);
  assert.equal(s.label, "UPI Transaction / UTR ID");
});
test("bank transfer asks for the bank reference and requires it", () => {
  const s = referenceSpec("bank_transfer");
  assert.equal(s.label, "Bank transaction reference");
  assert.equal(s.required, true);
});
test("cheque asks for the cheque number and requires it", () => {
  const s = referenceSpec("cheque");
  assert.equal(s.label, "Cheque number");
  assert.equal(s.required, true);
});
test("other is optional and says so", () => {
  const s = referenceSpec("other");
  assert.equal(s.label, "Reference / note — optional");
  assert.equal(s.required, false);
});
test("no UPI / cheque wording leaks into cash or other", () => {
  for (const m of ["cash", "other"]) {
    assert.doesNotMatch(referenceSpec(m).label, /UPI|UTR|[Cc]heque/);
  }
});

console.log("amount validation");

test("a valid full renewal payment has no errors", () => {
  assert.deepEqual(validatePaymentForm(valid()), {});
});
test("empty amount is reported", () => {
  assert.equal(validatePaymentForm(valid({ amountText: "" })).amount, "Enter the amount received.");
  assert.equal(validatePaymentForm(valid({ amountText: "   " })).amount, "Enter the amount received.");
});
test("garbage amount is invalid, not silently coerced", () => {
  assert.match(validatePaymentForm(valid({ amountText: "abc" })).amount, /valid amount/);
  assert.match(validatePaymentForm(valid({ amountText: "12.345" })).amount, /valid amount/);
  assert.match(validatePaymentForm(valid({ amountText: "1e5" })).amount, /valid amount/);
});
test("a negative amount is invalid", () => {
  assert.match(validatePaymentForm(valid({ amountText: "-500" })).amount, /valid amount/);
});
test("zero is refused", () => {
  assert.equal(validatePaymentForm(valid({ amountText: "0" })).amount, "Amount must be more than zero.");
  assert.equal(validatePaymentForm(valid({ amountText: "0.00" })).amount, "Amount must be more than zero.");
});
test("more than the payable amount is refused (no silent overpayment)", () => {
  const e = validatePaymentForm(valid({ amountText: "20000" }));
  assert.match(e.amount, /more than the .*19,999/);
});
test("exactly the payable amount is fine; a partial amount is fine", () => {
  assert.equal(validatePaymentForm(valid({ amountText: "19,999" })).amount, undefined);
  assert.equal(validatePaymentForm(valid({ amountText: "10000" })).amount, undefined);
  assert.equal(validatePaymentForm(valid({ amountText: "0.01" })).amount, undefined);
});
test("no ceiling for an untied payment", () => {
  const e = validatePaymentForm(valid({ target: "none", payableMinor: null, amountText: "500000" }));
  assert.equal(e.amount, undefined);
});
test("a ceiling of 0 / unknown does not block (nothing to compare against)", () => {
  assert.equal(validatePaymentForm(valid({ payableMinor: 0 })).amount, undefined);
  assert.equal(validatePaymentForm(valid({ payableMinor: null })).amount, undefined);
});

console.log("balance maths");

test("full payment leaves ₹0", () => {
  assert.equal(balanceAfter(1999900, 1999900), 0);
});
test("₹10,000 against ₹19,999 leaves ₹9,999", () => {
  assert.equal(balanceAfter(1999900, 1000000), 999900);
});
test("unknown figures give null, never NaN", () => {
  assert.equal(balanceAfter(null, 100), null);
  assert.equal(balanceAfter(100, null), null);
});
test("an overpayment never shows a negative balance", () => {
  assert.equal(balanceAfter(100, 500), 0);
});
test("parseAmountMinor does not alter what was typed", () => {
  assert.equal(parseAmountMinor("1,999.50"), 199950);
  assert.equal(parseAmountMinor(""), null);
  assert.equal(parseAmountMinor("x"), null);
});

console.log("payment date");

test("a missing date is reported", () => {
  assert.equal(validatePaymentForm(valid({ paidAtDate: "" })).date, "Pick the payment date.");
});
test("a malformed date is reported", () => {
  assert.equal(validatePaymentForm(valid({ paidAtDate: "06/10/2026" })).date, "Enter a valid payment date.");
});
test("a future date is refused", () => {
  assert.equal(validatePaymentForm(valid({ paidAtDate: "2026-10-07" })).date, "Payment date can't be in the future.");
});
test("today and an earlier (backdated) date are fine", () => {
  assert.equal(validatePaymentForm(valid({ paidAtDate: TODAY })).date, undefined);
  assert.equal(validatePaymentForm(valid({ paidAtDate: "2026-09-01" })).date, undefined);
});

console.log("reference requirement");

test("UPI without a UTR is refused; with one it passes", () => {
  assert.equal(validatePaymentForm(valid({ method: "upi" })).reference, "Enter the UPI transaction ID.");
  assert.equal(validatePaymentForm(valid({ method: "upi", reference: "  " })).reference, "Enter the UPI transaction ID.");
  assert.equal(validatePaymentForm(valid({ method: "upi", reference: "412345678901" })).reference, undefined);
});
test("bank transfer and cheque require their reference", () => {
  assert.ok(validatePaymentForm(valid({ method: "bank_transfer" })).reference);
  assert.ok(validatePaymentForm(valid({ method: "cheque" })).reference);
});
test("cash, card and other never require one", () => {
  for (const method of ["cash", "card", "other"]) {
    assert.equal(validatePaymentForm(valid({ method })).reference, undefined);
  }
});
test("an unknown method is refused", () => {
  assert.equal(validatePaymentForm(valid({ method: "" })).method, "Choose a payment method.");
  assert.equal(validatePaymentForm(valid({ method: "bitcoin" })).method, "Choose a payment method.");
});

console.log("purpose-specific requirements");

test("renewal needs a package", () => {
  assert.equal(validatePaymentForm(valid({ planId: "" })).package, "Choose a package.");
});
test("a custom membership needs a name, whole days and a price", () => {
  const e = validatePaymentForm(valid({ isCustom: true, planId: "", customName: "", customDays: "0", customPrice: "" }));
  assert.equal(e.customName, "Enter a name.");
  assert.equal(e.customDays, "Enter whole days.");
  assert.equal(e.customPrice, "Enter the price.");
  assert.equal(e.package, undefined);
  assert.equal(
    validatePaymentForm(valid({ isCustom: true, planId: "", customName: "Trial", customDays: "7", customPrice: "500" })).customName,
    undefined,
  );
  assert.equal(validatePaymentForm(valid({ isCustom: true, planId: "", customName: "T", customDays: "7.5", customPrice: "5" })).customDays, "Enter whole days.");
});
test("paying an existing membership needs one chosen", () => {
  assert.equal(
    validatePaymentForm(valid({ target: "current", subscriptionId: "", planId: "" })).membership,
    "Choose which membership this is for.",
  );
  assert.equal(validatePaymentForm(valid({ target: "current", subscriptionId: "s1", planId: "" })).membership, undefined);
});
test("package and membership checks are skipped when they do not apply", () => {
  const e = validatePaymentForm(valid({ target: "none", planId: "", subscriptionId: "", payableMinor: null }));
  assert.deepEqual(e, {});
});

console.log("switch immediately — what is lost");

const LIVE = { startDate: "2026-10-05", endDate: "2027-10-05", status: "active", groupId: "g1" };

test("a running term loses today → end date (the 364-day case)", () => {
  assert.equal(unusedDays(LIVE, "2026-10-06"), 364);
});
test("a term ending today has nothing left; an ended one has nothing", () => {
  assert.equal(unusedDays({ startDate: "2026-09-01", endDate: "2026-10-06" }, TODAY), 0);
  assert.equal(unusedDays({ startDate: "2026-08-01", endDate: "2026-09-01" }, TODAY), 0);
});
test("a booked term that has not started is wholly unused", () => {
  assert.equal(unusedDays({ startDate: "2026-11-01", endDate: "2026-11-30" }, TODAY), 30);
});
test("a different group is never ended by the switch", () => {
  const zumba = { ...LIVE, groupId: "g2" };
  const ended = termsEndedBySwitch([LIVE, zumba], { startDate: TODAY, endDate: "2027-10-05", groupId: "g1" });
  assert.deepEqual(ended, [LIVE]);
});
test("an unknown group (custom membership) is treated as possibly overlapping", () => {
  const ended = termsEndedBySwitch([LIVE], { startDate: TODAY, endDate: "2027-10-05", groupId: null });
  assert.equal(ended.length, 1);
});
test("cancelled and expired terms are not ended again", () => {
  const ended = termsEndedBySwitch(
    [{ ...LIVE, status: "cancelled" }, { ...LIVE, status: "expired" }],
    { startDate: TODAY, endDate: "2027-10-05", groupId: "g1" },
  );
  assert.equal(ended.length, 0);
});
test("a term wholly before the new start is untouched", () => {
  const ended = termsEndedBySwitch(
    [{ startDate: "2026-01-01", endDate: "2026-02-01", status: "active", groupId: "g1" }],
    { startDate: TODAY, endDate: "2027-10-05", groupId: "g1" },
  );
  assert.equal(ended.length, 0);
});
test("days across several terms add up; singular wording", () => {
  assert.equal(totalUnusedDays([LIVE, { startDate: "2027-10-06", endDate: "2027-10-15" }], TODAY), 364 + 10);
  assert.equal(daysLabel(1), "1 day");
  assert.equal(daysLabel(364), "364 days");
});

console.log("button wording");

test("renewal with an amount", () => {
  assert.equal(ctaLabel({ target: "renew", renewalMode: "chain", receivedMinor: 1999900, currency: "INR" }), "Record ₹19,999 payment & renew");
});
test("switching says so", () => {
  assert.equal(
    ctaLabel({ target: "renew", renewalMode: "now", receivedMinor: 1999900, currency: "INR" }),
    "Record ₹19,999 payment & switch membership",
  );
});
test("paying a balance is just a payment", () => {
  assert.equal(ctaLabel({ target: "current", renewalMode: "chain", receivedMinor: 1000000, currency: "INR" }), "Record ₹10,000 payment");
});
test("no usable amount yet falls back to the plain wording", () => {
  assert.equal(ctaLabel({ target: "none", renewalMode: "chain", receivedMinor: null, currency: "INR" }), "Record payment");
  assert.equal(ctaLabel({ target: "renew", renewalMode: "chain", receivedMinor: 0, currency: "INR" }), "Record payment & renew");
});

console.log("summary");

const base = {
  target: "renew",
  renewalMode: "chain",
  currency: "INR",
  receivedMinor: 1999900,
  method: "cash",
  paidAtDate: "2026-10-06",
  reference: "",
  planName: "12 Months · Cardio",
  period: { start: "2027-10-06", end: "2028-10-05" },
  startsOnPaymentDate: false,
  balanceMinor: 0,
};

test("a renewal summary shows amount, method, date and the period", () => {
  const s = buildPaymentSummary(base);
  assert.equal(s.headline, "₹19,999 Cash");
  assert.equal(s.received, "Received 6 Oct 2026");
  assert.equal(s.lines[0], "Membership renewal · 12 Months · Cardio");
  assert.match(s.lines[1], /6 Oct 2027 → 5 Oct 2028/);
  assert.equal(s.lines.length, 2);
});
test("a partial payment says how much stays unpaid", () => {
  const s = buildPaymentSummary({ ...base, receivedMinor: 1000000, balanceMinor: 999900 });
  assert.ok(s.lines.some((l) => /9,999.*remain unpaid/.test(l)));
});
test("a switch is labelled as one", () => {
  assert.match(buildPaymentSummary({ ...base, renewalMode: "now" }).lines[0], /^Immediate switch/);
});
test("a renewal with nothing to chain onto is a new membership", () => {
  assert.match(buildPaymentSummary({ ...base, startsOnPaymentDate: true }).lines[0], /^New membership/);
});
test("untied payments say so and carry no period", () => {
  const s = buildPaymentSummary({ ...base, target: "none", period: null, balanceMinor: null });
  assert.deepEqual(s.lines, ["Not tied to a membership"]);
});
test("the reference appears only for methods that have one", () => {
  const upi = buildPaymentSummary({ ...base, method: "upi", reference: "UTR1" });
  assert.ok(upi.lines.includes("Ref: UTR1"));
  const cash = buildPaymentSummary({ ...base, method: "cash", reference: "stale UTR left over" });
  assert.ok(!cash.lines.some((l) => l.startsWith("Ref:")));
});
test("a missing amount shows a dash, not ₹0", () => {
  assert.equal(buildPaymentSummary({ ...base, receivedMinor: null }).headline, "— Cash");
});

test("a paid current term and unpaid future renewal default to settling the existing term", () => {
  assert.equal(defaultPaymentTarget([
    { status: "active", outstandingMinor: 0 },
    { status: "active", outstandingMinor: 100000 },
  ]), "current");
});
test("an unavailable balance does not silently default to another renewal", () => {
  assert.equal(defaultPaymentTarget([{ status: "active", outstandingMinor: null }]), "current");
});
test("cancelled periods do not count as payable balances", () => {
  assert.equal(defaultPaymentTarget([
    { status: "active", outstandingMinor: 0 },
    { status: "cancelled", outstandingMinor: 100000 },
  ]), "renew");
});
test("a member without any period defaults to an untied payment", () => {
  assert.equal(defaultPaymentTarget([]), "none");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
