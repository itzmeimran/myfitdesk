import assert from "node:assert/strict";
import { gstAmountMinor, perMonthMinor, planTotalMinor } from "../src/features/plans/pricing.ts";

assert.equal(planTotalMinor(100000, true, 18, 5), 118000);
assert.equal(planTotalMinor(100000, true, null, 18), 118000);
assert.equal(planTotalMinor(100000, true, 0, 18), 100000);
assert.equal(planTotalMinor(100000, false, 18, 18), 100000);
assert.equal(planTotalMinor(100000, true, null, null), 100000);
assert.equal(gstAmountMinor(99950, 18), 17991);
assert.equal(planTotalMinor(99950, true, 18, null), 117941);
assert.equal(perMonthMinor(planTotalMinor(99950, true, 18, null), 90), 39300);
console.log("Plan pricing: GST, gym default, zero override, disabled GST and paise rounding passed.");
