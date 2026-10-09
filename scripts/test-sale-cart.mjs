import assert from "node:assert/strict";
import { priceCartLine, summarizeCart } from "../src/features/inventory/cart-math.ts";

let checks = 0;
function test(name, run) { run(); checks++; console.log(`PASS ${name}`); }
const line = (extra = {}) => ({ quantity: "1", unitPrice: "200.00", discountMode: "amount", discountValue: "", gstPercent: "", ...extra });

test("a plain line is quantity times price", () => {
  const priced = priceCartLine(line({ quantity: "3" }), 10, 10000);
  assert.deepEqual([priced.error, priced.grossMinor, priced.totalMinor, priced.costMinor], [null, 60000, 60000, 30000]);
});

test("matches the database: 3 x 200 - 10 discount, 18% GST is 696.20", () => {
  // The same figures migration 0110's test asserts (69620 minor units).
  const priced = priceCartLine(line({ quantity: "3", discountValue: "10" , gstPercent: "18" }), 10, 10000);
  assert.deepEqual([priced.baseMinor, priced.gstMinor, priced.totalMinor], [59000, 10620, 69620]);
});

test("percentage discount is taken off the line before GST", () => {
  const priced = priceCartLine(line({ quantity: "2", discountMode: "percent", discountValue: "10", gstPercent: "5" }), 5, 0);
  assert.deepEqual([priced.discountMinor, priced.baseMinor, priced.gstMinor], [4000, 36000, 1800]);
});

test("bad quantity, price, discount and GST each name the problem and carry no figures", () => {
  assert.match(priceCartLine(line({ quantity: "0" }), 5, 0).error, /quantity/);
  assert.match(priceCartLine(line({ quantity: "1.5" }), 5, 0).error, /quantity/);
  assert.match(priceCartLine(line({ quantity: "6" }), 5, 0).error, /Only 5 sellable units/);
  assert.match(priceCartLine(line({ quantity: "6" }), 1, 0).error, /Only 1 sellable unit available/);
  assert.match(priceCartLine(line({ unitPrice: "abc" }), 5, 0).error, /selling price/);
  assert.match(priceCartLine(line({ discountValue: "500" }), 5, 0).error, /more than the line amount/);
  assert.match(priceCartLine(line({ discountMode: "percent", discountValue: "101" }), 5, 0).error, /0% and 100%/);
  assert.match(priceCartLine(line({ gstPercent: "150" }), 5, 0).error, /GST/);
  assert.equal(priceCartLine(line({ quantity: "0" }), 5, 0).totalMinor, 0);
});

test("the cart total is the sum of its lines and is only valid when every line is", () => {
  const a = priceCartLine(line({ quantity: "2" }), 9, 5000);
  const b = priceCartLine(line({ unitPrice: "300.00", gstPercent: "18" }), 9, 10000);
  const summary = summarizeCart([a, b]);
  assert.equal(summary.subtotalMinor, 40000 + 30000);
  assert.equal(summary.gstMinor, 5400);
  assert.equal(summary.totalMinor, 40000 + 35400);
  assert.equal(summary.profitMinor, (40000 - 10000) + (30000 - 10000));
  assert.equal(summary.valid, true);
  const broken = summarizeCart([a, priceCartLine(line({ quantity: "99" }), 9, 0)]);
  assert.equal(broken.valid, false);
  assert.equal(summarizeCart([]).valid, false);
});

console.log(`\n${checks}/${checks} sale cart checks passed`);
