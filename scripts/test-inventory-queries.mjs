import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";
import { inventoryRows, inventoryFinancialEntries, inventoryLossMinor } from "../src/features/inventory/financial-entries.ts";
import { inventoryView } from "../src/features/inventory/view.ts";
import { stockSummary } from "../src/features/inventory/status.ts";
import { listProducts, listMemberProductPurchases, listProductTransactions } from "../src/features/inventory/queries.ts";
import { getFinancialReport } from "../src/features/reports/queries.ts";
import { resolvePeriod } from "../src/features/reports/period.ts";
let checks = 0;
async function test(name, run) { await run(); checks++; console.log(`PASS ${name}`); }
const scope = { organization_id: "org", branch_id: "branch" };
const product = (id, extra = {}) => ({ id, ...scope, name: id, product_code: id, category: "supplements", currency: "INR", status: "active", deleted_at: null, sku: null, current_stock: 3, low_stock_threshold: 1, average_cost_minor: 100, selling_price_minor: 200, expiry_date: null, ...extra });
function cappedClient(tables) {
  const client = createFakeSupabase(tables);
  const from = client.from.bind(client);
  client.from = (table) => { const query = from(table); const range = query.range.bind(query); query.range = (start, end) => range(start, Math.min(end, start + 36)); return query; };
  return client;
}
await test("complete totals across 1,007 products with a 37-row API cap", async () => {
  const client = cappedClient({ inventory_products: Array.from({ length: 1007 }, (_, i) => product(`p${String(i).padStart(4, "0")}`)) });
  const products = await listProducts(client, "org", "branch", "all");
  assert.equal(products.length, 1007);
  assert.equal(products.reduce((sum, row) => sum + row.current_stock * row.average_cost_minor, 0), 302100);
  const page = inventoryView(products, { page: "41", pageSize: "25" });
  assert.equal(page.products.length, 7); assert.equal(page.total, 1007);
});
await test("expired stock remains visible beside a fresh batch and zero stock does not alert", () => {
  const summary = stockSummary(product("mixed", { current_stock: 8 }), [{ remaining_quantity: 3, expiry_date: "2026-10-07" }, { remaining_quantity: 5, expiry_date: "2026-10-15" }], "2026-10-08", "2026-11-07");
  assert.deepEqual(summary, { expired_stock: 3, expiring_stock: 5, sellable_stock: 5, unbatched_stock: 0, next_batch_expiry: "2026-10-15", batch_stock_mismatch: false });
  const inconsistent = stockSummary(product("zero", { current_stock: 0 }), [{ remaining_quantity: 5, expiry_date: "2026-10-15" }], "2026-10-08", "2026-11-07");
  assert.equal(inconsistent.batch_stock_mismatch, true); assert.equal(inconsistent.expiring_stock, 0);
  assert.equal(stockSummary(product("empty", { current_stock: 0, expiry_date: "2026-10-10" }), [], "2026-10-08", "2026-11-07").expiring_stock, 0);
});
await test("filter counts follow search/category; archived expiry and loss margins remain visible", () => {
  const products = [product("archived", { status: "inactive", expired_stock: 2, expiring_stock: 0, sellable_stock: 1 }), product("fresh", { expired_stock: 0, expiring_stock: 0, sellable_stock: 3 }), product("empty", { expired_stock: 0, expiring_stock: 0, sellable_stock: 0 })];
  const view = inventoryView(products, { filter: "expired", q: "arch", page: "999" });
  assert.equal(view.counts.expired, 1); assert.equal(view.counts.active, 0); assert.equal(view.page, 1); assert.equal(view.products[0].id, "archived");
  assert.equal(inventoryView(products, { filter: "out_of_stock" }).products[0].id, "empty");
});
const sale = { id: "sale", ...scope, product_id: "p", member_id: "member", quantity: 2, unit_price_minor: 2000, base_amount_minor: 3800, discount_minor: 200, gst_amount_minor: 684, final_amount_minor: 4484, total_cost_minor: 2000, payment_method: "cash", sale_date: "2026-09-10", currency: "INR" };
const refund = { id: "return", ...scope, product_id: "p", sale_id: "sale", quantity: 1, base_amount_minor: 1900, discount_minor: 100, gst_amount_minor: 342, refund_amount_minor: 2242, total_cost_minor: 1000, payment_method: "upi", return_date: "2026-10-02" };
await test("refunds use their event date, method and original cost; unrelated branches are excluded", async () => {
  const client = cappedClient({ inventory_sales: [sale], inventory_returns: [refund, { ...refund, id: "other", branch_id: "other" }] });
  const entries = await inventoryFinancialEntries(client, "org", ["branch"], "2026-10-01", "2026-10-31");
  assert.equal(entries.length, 1); assert.equal(entries[0].final_amount_minor, -2242); assert.equal(entries[0].total_cost_minor, -1000); assert.equal(entries[0].payment_method, "upi");
});
await test("member purchase totals deduct refunds while retaining original sale quantities", async () => {
  const client = cappedClient({ inventory_sales: [sale], inventory_returns: [refund] });
  const [row] = await listMemberProductPurchases(client, "org", "member");
  assert.equal(row.finalAmountMinor, 2242); assert.equal(row.quantity, 2); assert.equal(row.returnedQuantity, 1); assert.equal(row.refundedMinor, 2242);
});
await test("negative stock corrections count as losses; purchases and returns do not", async () => {
  const client = cappedClient({ inventory_transactions: ["damaged", "expired", "adjustment", "sale", "purchase", "return"].map((transaction_type) => ({ id: transaction_type, ...scope, transaction_type, quantity_change: -2, unit_cost_minor: 100, created_at: "2026-10-02T00:00:00Z" })) });
  assert.equal(await inventoryLossMinor(client, "org", ["branch"], "2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z"), 600);
});
await test("a loss-only report is populated and archived stock remains in valuation", async () => {
  const client = createFakeSupabase({ inventory_products: [product("archived", { status: "inactive" })], inventory_transactions: [{ id: "loss", ...scope, transaction_type: "expired", quantity_change: -2, unit_cost_minor: 100, created_at: "2026-10-02T00:00:00Z" }] });
  client.db.rpcResults.org_staff_directory = [];
  const report = await getFinancialReport(client, { organizationId: "org", branchIds: ["branch"], timeZone: "Asia/Kolkata", currency: "INR", period: resolvePeriod("custom", "Asia/Kolkata", { start: "2026-10-01", end: "2026-10-31" }), branches: [{ id: "branch", name: "Main" }], scopeLabel: "Main", isAllBranches: false });
  assert.equal(report.hasData, true); assert.equal(report.profitability.inventoryLossMinor, 200); assert.equal(report.profitability.netProfitMinor, -200); assert.equal(report.inventory.valueMinor, 300);
});
await test("history pagination has complete counts, type filters and clamps stale pages", async () => {
  const client = createFakeSupabase({ inventory_transactions: Array.from({ length: 30 }, (_, i) => ({ id: i, ...scope, product_id: "p", transaction_type: "expired", reference_table: null, reference_id: null, created_by: null, created_at: "2026-10-02T00:00:00Z" })) });
  const history = await listProductTransactions(client, "org", "branch", "p", 99, 25, "expired");
  assert.equal(history.total, 30); assert.equal(history.page, 2); assert.equal(history.rows.length, 5);
});
await test("later-page failures surface rather than returning incomplete totals", async () => {
  await assert.rejects(() => inventoryRows("failed page", async (from) => from ? { data: null, error: { message: "unavailable" } } : { data: Array.from({ length: 37 }, (_, i) => ({ i })), error: null }), /unavailable/);
});
console.log(`${checks} inventory query checks passed.`);
