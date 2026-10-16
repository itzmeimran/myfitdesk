/**
 * Revenue Report aggregation — everything the report folds out of payments,
 * product sales, expenses, purchases, terms and MyFitDesk charges.
 *
 * Run: `npm run test:revenue-report`
 *
 * Drives the real `getFinancialReport` against the in-memory PostgREST
 * stand-in, so it proves the arithmetic and the attribution rules (what is
 * counted, what deliberately is not, which period it lands in) — never the
 * SQL or RLS. Every expected figure below was worked out by hand from the
 * fixture, not copied from the output.
 */
import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";
import { getFinancialReport } from "../src/features/reports/queries.ts";
import { resolvePeriod } from "../src/features/reports/period.ts";
import { downloadReportPdf, reportPdfBytes } from "../src/features/reports/report-pdf.ts";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

const ORG = "o1";
const BRANCH = "b1";
const TZ = "Asia/Kolkata";
const period = resolvePeriod("custom", TZ, { start: "2026-09-01", end: "2026-09-30" });

const pay = (id, over) => ({
  id,
  organization_id: ORG,
  branch_id: BRANCH,
  currency: "INR",
  method: "cash",
  status: "succeeded",
  refunded_at: null,
  subscription_id: null,
  member_id: "m1",
  gst_amount_minor: null,
  recorded_by: "u-owner",
  ...over,
});
const sub = (id, over) => ({
  id,
  organization_id: ORG,
  branch_id: BRANCH,
  member_id: `m-${id}`,
  plan_name_snapshot: "Monthly",
  status: "active",
  deleted_at: null,
  group_id: "g-main",
  created_at: "2026-01-01T00:00:00Z",
  ...over,
});
const sale = (over) => ({
  organization_id: ORG,
  branch_id: BRANCH,
  discount_minor: 0,
  gst_amount_minor: 0,
  payment_method: "cash",
  ...over,
});
const expense = (over) => ({
  organization_id: ORG,
  branch_id: BRANCH,
  gst_amount_minor: 0,
  is_recurring_generated: false,
  ...over,
});

function fixture() {
  return {
    plan_groups: [
      { id: "g-main", organization_id: ORG, name: "Main Gym" },
      { id: "g-zumba", organization_id: ORG, name: "Zumba" },
    ],
    member_subscriptions: [
      // Started in September.
      sub("s1", { start_date: "2026-09-05", agreed_price_minor: 100000 }),
      sub("s2", { start_date: "2026-09-10", agreed_price_minor: 50000, group_id: "g-zumba" }),
      sub("s3", { start_date: "2026-09-12", agreed_price_minor: 80000, group_id: "g-zumba" }),
      // An older term for s1's member — makes s1 a renewal, not a first term.
      sub("s0", { member_id: "m-s1", start_date: "2026-08-01", agreed_price_minor: 90000, created_at: "2026-08-01T00:00:00Z" }),
      // Cancelled and soft-deleted terms must not count as sold.
      sub("sx", { start_date: "2026-09-15", agreed_price_minor: 999999, status: "cancelled" }),
      sub("sy", { start_date: "2026-09-16", agreed_price_minor: 999999, deleted_at: "2026-09-17T00:00:00Z" }),
    ],
    payments: [
      // IST September = 2026-08-31T18:30Z .. 2026-09-30T18:30Z
      pay("p1", { amount_minor: 118000, gst_amount_minor: 18000, subscription_id: "s1", paid_at: "2026-09-06T05:00:00Z" }),
      pay("p2", { amount_minor: 30000, method: "upi", subscription_id: "s3", paid_at: "2026-09-13T05:00:00Z", recorded_by: "u-staff" }),
      pay("p3", { amount_minor: 20000, paid_at: "2026-09-14T05:00:00Z", recorded_by: null }),
      pay("p4", { amount_minor: 50000, status: "pending_confirmation", subscription_id: "s2", paid_at: "2026-09-11T05:00:00Z" }),
      pay("p5", { amount_minor: 10000, status: "refunded", refunded_at: "2026-09-20T05:00:00Z", paid_at: "2026-09-07T05:00:00Z" }),
      // Previous period (August).
      pay("pa", { amount_minor: 90000, subscription_id: "s0", paid_at: "2026-08-05T05:00:00Z" }),
    ],
    inventory_products: [
      { id: "pr1", organization_id: ORG, branch_id: BRANCH, name: "Whey 1kg", current_stock: 5, average_cost_minor: 1000, low_stock_threshold: 2, expiry_date: null, status: "active", deleted_at: null },
      { id: "pr2", organization_id: ORG, branch_id: BRANCH, name: "Shaker", current_stock: 1, average_cost_minor: 500, low_stock_threshold: 2, expiry_date: null, status: "active", deleted_at: null },
    ],
    inventory_sales: [
      sale({ id: "i1", product_id: "pr1", quantity: 2, base_amount_minor: 40000, gst_amount_minor: 7200, final_amount_minor: 47200, discount_minor: 2000, total_cost_minor: 20000, sale_date: "2026-09-08" }),
      sale({ id: "i2", product_id: "pr2", quantity: 1, base_amount_minor: 10000, final_amount_minor: 10000, total_cost_minor: 6000, payment_method: "upi", sale_date: "2026-09-20" }),
      sale({ id: "i0", product_id: "pr1", quantity: 1, base_amount_minor: 30000, final_amount_minor: 30000, total_cost_minor: 15000, sale_date: "2026-08-10" }),
    ],
    inventory_purchases: [
      { id: "u1", organization_id: ORG, branch_id: BRANCH, gst_amount_minor: 3600, total_cost_minor: 23600, purchase_date: "2026-09-03" },
    ],
    expenses: [
      expense({ id: "e1", category: "Rent", amount_minor: 100000, expense_date: "2026-09-02" }),
      // Same purchase recorded as an expense — its GST must NOT be counted twice.
      expense({ id: "e2", category: "Inventory Purchase", amount_minor: 20000, gst_amount_minor: 3600, expense_date: "2026-09-03" }),
      expense({ id: "e3", category: "Electricity", amount_minor: 8000, gst_amount_minor: 1440, is_recurring_generated: true, expense_date: "2026-09-04" }),
      expense({ id: "e4", category: "Rent", amount_minor: 90000, expense_date: "2026-08-02" }),
    ],
    platform_payments: [
      { id: "pp1", organization_id: ORG, status: "succeeded", amount_minor: 44900, paid_at: "2026-09-02T05:00:00Z" },
      { id: "pp2", organization_id: ORG, status: "created", amount_minor: 99999, paid_at: "2026-09-02T05:00:00Z" },
    ],
    whatsapp_credit_purchases: [
      { id: "wc1", organization_id: ORG, status: "succeeded", amount_minor: 100000, paid_at: "2026-09-09T05:00:00Z" },
    ],
  };
}

function client(seed = fixture()) {
  const supabase = createFakeSupabase(seed);
  supabase.db.rpcResults.org_staff_directory = [
    { id: "sm1", user_id: "u-owner", first_name: "Asha", last_name: "Rao", role: "owner", branch_id: null },
    { id: "sm2", user_id: "u-staff", first_name: null, last_name: null, role: "staff", branch_id: BRANCH },
  ];
  return supabase;
}

const input = {
  organizationId: ORG,
  gymName: "Test Gym",
  currency: "INR",
  timeZone: TZ,
  weekStart: "Monday",
  period,
  branches: [{ id: BRANCH, name: "Main" }],
  scopeLabel: "Main",
  isAllBranches: false,
};

const report = await getFinancialReport(client(), input);
const slice = (list, key) => list.find((s) => s.key === key);

await test("revenue: gross, refunds and net are unchanged by the new sources", () => {
  assert.equal(report.revenue.totalMinor, 178000);
  assert.equal(report.revenue.refundedMinor, 10000);
  assert.equal(report.revenue.netMinor, 168000);
  assert.equal(report.revenue.comparison.previousMinor, 90000);
});

await test("product sales: revenue, collected, discount, GST, COGS, units", () => {
  assert.equal(report.product.revenueMinor, 50000);
  assert.equal(report.product.collectedMinor, 57200);
  assert.equal(report.product.discountMinor, 2000);
  assert.equal(report.product.gstMinor, 7200);
  assert.equal(report.product.cogsMinor, 26000);
  assert.equal(report.product.grossProfitMinor, 24000);
  assert.equal(report.product.unitsSold, 3);
  assert.equal(report.product.comparison.previousMinor, 30000);
});

await test("top products carry names and per-product profit", () => {
  assert.deepEqual(
    report.product.topProducts.map((p) => [p.name, p.units, p.revenueMinor, p.profitMinor]),
    [["Whey 1kg", 2, 40000, 20000], ["Shaker", 1, 10000, 4000]],
  );
});

await test("combined total adds product sales to net payments, against the previous period", () => {
  assert.equal(report.combined.paymentsNetMinor, 168000);
  assert.equal(report.combined.productMinor, 57200);
  assert.equal(report.combined.totalMinor, 225200);
  assert.equal(report.combined.comparison.previousMinor, 120000);
});

await test("sources include product sales; payment methods include the sale's method", () => {
  assert.equal(slice(report.sources, "membership").amountMinor, 148000);
  assert.equal(slice(report.sources, "other").amountMinor, 30000);
  assert.equal(slice(report.sources, "product").amountMinor, 57200);
  assert.equal(slice(report.methods, "cash").amountMinor, 118000 + 20000 + 10000 + 47200);
  assert.equal(slice(report.methods, "upi").amountMinor, 30000 + 10000);
});

await test("revenue by plan group uses the group's name", () => {
  assert.deepEqual(
    report.groups.map((g) => [g.label, g.amountMinor]),
    [["Main Gym", 118000], ["Zumba", 30000]],
  );
});

await test("collected-by: names resolved, unnamed staff and system settlements kept apart", () => {
  const byLabel = Object.fromEntries(report.collectors.map((c) => [c.label, c.amountMinor]));
  assert.deepEqual(byLabel, { "Asha Rao": 128000, "Team member": 30000, "Online / system": 20000 });
});

await test("memberships sold vs collected: only terms started in the period, cancelled/deleted excluded", () => {
  assert.deepEqual(report.receivables, {
    termsSold: 3,
    soldMinor: 230000,
    // s1 overpaid (118000 against 100000) is capped; s3 paid 30000; s2's pending payment is not money received.
    collectedMinor: 130000,
    balanceDueMinor: 100000,
    termsWithBalance: 2,
  });
});

await test("expenses: GST on an Inventory Purchase entry is not counted again", () => {
  assert.equal(report.expenses.totalMinor, 128000);
  assert.equal(report.expenses.operatingMinor, 108000);
  assert.equal(report.expenses.gstPaidMinor, 1440);
  assert.equal(report.expenses.recurringMinor, 8000);
  assert.equal(report.expenses.recurringCount, 1);
});

await test("GST: paid covers purchases AND expenses; net is collected less paid", () => {
  assert.equal(report.gst.collectedMinor, 18000 + 7200);
  assert.equal(report.gst.paidOnPurchasesMinor, 3600);
  assert.equal(report.gst.paidOnExpensesMinor, 1440);
  assert.equal(report.gst.paidMinor, 5040);
  assert.equal(report.gst.netMinor, 25200 - 5040);
});

await test("profit: gross, net, and the like-for-like previous-period net", () => {
  assert.equal(report.profitability.grossProfitMinor, 150000 + 50000 - 26000);
  assert.equal(report.profitability.netProfitMinor, 174000 - 108000);
  assert.equal(report.profitability.netComparison.previousMinor, 105000 - 90000);
  assert.equal(Math.round(report.profitability.netComparison.percentChange), 340);
});

await test("a loss-making previous period yields no percentage change", async () => {
  const seed = fixture();
  seed.expenses.push(expense({ id: "e5", category: "Rent", amount_minor: 500000, expense_date: "2026-08-03" }));
  const r = await getFinancialReport(client(seed), input);
  assert.ok(r.profitability.netComparison.previousMinor < 0);
  assert.equal(r.profitability.netComparison.percentChange, null);
});

await test("MyFitDesk charges: only succeeded subscription payments and credit purchases", () => {
  assert.deepEqual(report.platformCosts, {
    subscriptionMinor: 44900,
    whatsappCreditsMinor: 100000,
    totalMinor: 144900,
  });
});

await test("trend buckets product sales and expenses on their own dates", () => {
  const total = (key) => report.trend.reduce((sum, t) => sum + t[key], 0);
  assert.equal(total("productMinor"), 57200);
  assert.equal(total("expensesMinor"), 128000);
  assert.equal(total("revenueMinor"), 178000);
});

await test("insights: capped, and money owed / profit / GST outrank generic observations", () => {
  const ids = report.insights.map((i) => i.id);
  assert.equal(ids.length, 6);
  for (const id of ["receivables", "pending", "net-profit", "gst-collected"]) {
    assert.ok(ids.includes(id), `${id} missing from ${ids.join()}`);
  }
  const gst = report.insights.find((i) => i.id === "gst-collected").text;
  assert.match(gst, /payable/);
});

await test("insights: a discount is called out when there is room for it", async () => {
  const seed = fixture();
  seed.payments = seed.payments.filter((p) => p.id === "p1");
  seed.expenses = [];
  seed.platform_payments = [];
  seed.whatsapp_credit_purchases = [];
  const r = await getFinancialReport(client(seed), input);
  assert.ok(r.insights.some((i) => i.id === "product-discounts"), r.insights.map((i) => i.id).join());
});

await test("a period with product sales but no member payments is not 'empty'", async () => {
  const seed = fixture();
  seed.payments = [];
  seed.member_subscriptions = [];
  seed.expenses = [];
  seed.platform_payments = [];
  seed.whatsapp_credit_purchases = [];
  const r = await getFinancialReport(client(seed), input);
  assert.equal(r.revenue.transactions, 0);
  assert.equal(r.hasData, true);
  assert.equal(r.receivables, null);
});

await test("a period with nothing recorded anywhere is still empty", async () => {
  const r = await getFinancialReport(client({ payments: [] }), input);
  assert.equal(r.hasData, false);
  assert.equal(r.product, null);
  assert.equal(r.platformCosts, null);
});

await test("past 1,000 rows: every product sale is summed, not just the first page", async () => {
  const seed = fixture();
  seed.inventory_sales = Array.from({ length: 2300 }, (_, i) =>
    sale({ id: `bulk-${i}`, product_id: "pr1", quantity: 1, base_amount_minor: 100, final_amount_minor: 100, total_cost_minor: 40, sale_date: "2026-09-10" }),
  );
  const r = await getFinancialReport(client(seed), input);
  assert.equal(r.product.transactions, 2300);
  assert.equal(r.product.revenueMinor, 230000);
  assert.equal(r.product.cogsMinor, 92000);
});

await test("a gym with no Inventory/Expenses/plan-group tables still gets a payments report", async () => {
  const seed = fixture();
  delete seed.inventory_sales;
  delete seed.inventory_products;
  delete seed.inventory_purchases;
  delete seed.expenses;
  delete seed.plan_groups;
  const r = await getFinancialReport(client(seed), input);
  assert.equal(r.revenue.netMinor, 168000);
  assert.equal(r.product, null);
  assert.equal(r.expenses.transactions, 0);
});

await test("PDF: mobile bytes use the existing PDF generator", async () => {
  const bytes = Buffer.from(await reportPdfBytes(report));
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok((bytes.toString("latin1").match(/\/Type \/Page(?![a-z])/g) ?? []).length >= 2);
});

await test("PDF: builds without error for a full report and an empty one", async () => {
  // jsPDF's Node build writes the file into the working directory, so run
  // from a throwaway one.
  const dir = mkdtempSync(join(tmpdir(), "revenue-pdf-"));
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    const pageCount = () => {
      const file = readdirSync(dir).find((name) => name.endsWith(".pdf"));
      assert.ok(file, "no PDF was written");
      const bytes = readFileSync(join(dir, file)).toString("latin1");
      rmSync(join(dir, file));
      return (bytes.match(/\/Type \/Page(?![a-z])/g) ?? []).length;
    };
    await downloadReportPdf(report, null);
    const n = pageCount(); assert.ok(n >= 2, `a full report should run to more than one page, got ${n}`);
    const empty = await getFinancialReport(client({ payments: [] }), input);
    await downloadReportPdf(empty, null);
    assert.ok(pageCount() >= 1);
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`${passed} passed, ${failures.length} failed`);
for (const { name, error } of failures) {
  console.error(`\nFAIL: ${name}\n${error.stack ?? error}`);
}
if (failures.length > 0) process.exit(1);
