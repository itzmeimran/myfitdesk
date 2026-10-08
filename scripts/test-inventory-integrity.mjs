import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const org = "11111111-1111-4111-8111-111111111111";
const branch = "22222222-2222-4222-8222-222222222222";
let checks = 0;
async function test(name, run) { await run(); checks++; console.log(`PASS ${name}`); }
await db.exec(`
  create schema auth; create schema app; create role anon; create role authenticated; create role service_role;
  create table auth.users(id uuid primary key);
  create table public.organizations(id uuid primary key, default_currency char(3));
  create table public.branches(id uuid, organization_id uuid, unique(id,organization_id));
  create table public.members(id uuid, organization_id uuid, branch_id uuid, deleted_at timestamptz, unique(id,organization_id));
  create table public.recurring_expenses(id uuid primary key);
  create function auth.uid() returns uuid language sql as 'select nullif(current_setting(''test.user_id'',true),'''')::uuid';
  create function app.current_user_org_ids() returns uuid[] language sql as 'select array[''${org}''::uuid]';
  create function app.current_user_branch_ids() returns uuid[] language sql as 'select array[''${branch}''::uuid]';
  create function app.is_owner(uuid) returns boolean language sql as 'select coalesce(current_setting(''test.owner'',true),''true'')::boolean';
  create function app.is_owner_or_staff(uuid) returns boolean language sql as 'select true';
  create function app.set_updated_at() returns trigger language plpgsql as 'begin new.updated_at=now(); return new; end';
  insert into public.organizations values('${org}','INR'); insert into public.branches values('${branch}','${org}');
`);
const baseline = readFileSync("supabase/migrations/0058_inventory_expenses_gst_leads.sql", "utf8");
await db.exec(baseline.slice(baseline.indexOf("create table public.inventory_products"), baseline.indexOf("-- 3. Expenses")).replace(/-- ─[^\n]*\n/g, ""));
await db.exec(baseline.slice(baseline.indexOf("create table public.expenses ("), baseline.indexOf("create index expenses_branch_date_idx")));
await db.exec("alter table public.inventory_products add deleted_at timestamptz, add image_path text;");
await db.exec(readFileSync("supabase/migrations/0081_inventory_reliability_and_batches.sql", "utf8"));
await db.exec(readFileSync("supabase/migrations/0109_inventory_integrity_returns_and_batches.sql", "utf8"));

const rows = async (sql, values = []) => (await db.query(sql, values)).rows;
const scalar = async (sql, values = []) => Object.values((await rows(sql, values))[0])[0];
const today = await scalar("select (now() at time zone 'Asia/Kolkata')::date::text");
const date = async (days) => scalar("select ($1::date+$2::integer)::text", [today, days]);
const newProduct = async (key, extra = {}) => scalar("select public.create_inventory_product($1,$2,$3,$4)", [org, branch, {
  name: key, category: "supplements", purchase_price_minor: 10000, selling_price_minor: 20000, ...extra,
}, key]);
const purchase = async (product, key, qty, cost, received, expiry, expense = false, receipt = null) => scalar(
  "select public.record_inventory_purchase($1,$2,$3,$4,$5,null,null,$6,null,null,$7,$8,'cash',$9,$10)",
  [org, branch, product, qty, cost, received, expiry, expense, key, receipt]);
const sale = async (product, key, qty, price = 20000, discount = 0, gst = null) => scalar(
  "select public.record_inventory_sale($1,$2,$3,null,$4,$5,$6,$7,'cash',null,null,$8)",
  [org, branch, product, qty, price, discount, gst, key]);
const adjustment = async (product, type, qty, actual, batch, key) => scalar(
  "select public.record_inventory_adjustment($1,$2,$3,$4,$5,'Audit reason',$6,$7,$8)", [org, branch, product, type, qty, actual, key, batch]);
const refund = async (saleId, key, qty, restock) => scalar("select public.record_inventory_return($1,$2,$3,$4,'cash','Customer return',$5)", [org, saleId, qty, restock, key]);

await test("product and opening stock commit together; retries cannot duplicate them", async () => {
  const product = await newProduct("opening", { opening_stock: 3 });
  assert.equal(await newProduct("opening", { opening_stock: 3 }), product);
  assert.equal(await scalar("select current_stock from inventory_products where id=$1", [product]), 3);
  assert.equal(await scalar("select count(*)::integer from inventory_transactions where product_id=$1", [product]), 1);
  await assert.rejects(() => newProduct("opening", { opening_stock: 4 }), /different product/);
  const yesterday = await date(-1);
  await assert.rejects(() => newProduct("bad-opening", { opening_stock: 2, opening_date: today, expiry_date: yesterday }), /Expiry date/);
  assert.equal(await scalar("select count(*)::integer from inventory_products where name='bad-opening'"), 0);
});

const product = await newProduct("batch stock");
const later = await purchase(product, "later-expiry", 5, 10000, await date(-30), await date(30));
const expired = await purchase(product, "expired", 5, 10000, await date(-20), await date(-1));
const sooner = await purchase(product, "sooner-expiry", 5, 10000, await date(-10), await date(3));
await test("sales exclude expired units and consume the earliest usable expiry first", async () => {
  await assert.rejects(() => sale(product, "oversell-expired", 11), /sellable units/);
  await sale(product, "fefo", 2);
  assert.equal(await scalar("select remaining_quantity from inventory_purchases where id=$1", [sooner]), 3);
  assert.equal(await scalar("select remaining_quantity from inventory_purchases where id=$1", [later]), 5);
  assert.equal(await scalar("select remaining_quantity from inventory_purchases where id=$1", [expired]), 5);
});
await test("expiry write-off requires the correct batch and leaves fresh stock intact", async () => {
  await assert.rejects(() => adjustment(product, "expired", 1, null, null, "missing-batch"), /Choose the batch/);
  await assert.rejects(() => adjustment(product, "expired", 1, null, later, "fresh-writeoff"), /not expired/);
  await adjustment(product, "expired", 2, null, expired, "targeted-writeoff");
  assert.equal(await scalar("select remaining_quantity from inventory_purchases where id=$1", [expired]), 3);
  assert.equal(await scalar("select remaining_quantity from inventory_purchases where id=$1", [later]), 5);
});
await test("idempotent replay preserves stock and rejects a changed transaction", async () => {
  const before = await scalar("select current_stock from inventory_products where id=$1", [product]);
  await sale(product, "fefo", 2);
  assert.equal(await scalar("select current_stock from inventory_products where id=$1", [product]), before);
  await assert.rejects(() => sale(product, "fefo", 1), /different sale/);
  await assert.rejects(() => purchase(product, "later-expiry", 6, 10000, today, null), /different purchase/);
});
await test("linked return restores original batch, reverses original cost, and cannot over-return", async () => {
  const saleId = await scalar("select id from inventory_sales where idempotency_key='fefo'");
  const before = await scalar("select current_stock from inventory_products where id=$1", [product]);
  const id = await refund(saleId, "restock", 1, true);
  assert.equal(await refund(saleId, "restock", 1, true), id);
  assert.equal(await scalar("select current_stock from inventory_products where id=$1", [product]), before + 1);
  assert.equal(await scalar("select remaining_quantity from inventory_purchases where id=$1", [sooner]), 4);
  assert.equal(await scalar("select total_cost_minor from inventory_returns where id=$1", [id]), 10000);
  await assert.rejects(() => refund(saleId, "over-return", 2, true), /Only 1 units/);
  await assert.rejects(() => adjustment(product, "return", 1, null, null, "old-return"), /original sale/);
});
await test("multiple partial refunds sum to the exact discounted GST bill; unusable returns do not reverse COGS", async () => {
  const roundingProduct = await newProduct("rounding", { opening_stock: 3 });
  const id = await sale(roundingProduct, "rounding-sale", 3, 101, 2, 33.33);
  await refund(id, "rounding-1", 1, false);
  await refund(id, "rounding-2", 1, false);
  await refund(id, "rounding-3", 1, true);
  const total = (await rows("select sum(refund_amount_minor)::bigint refund,sum(base_amount_minor)::bigint base,sum(gst_amount_minor)::bigint gst,sum(total_cost_minor)::bigint cost from inventory_returns where sale_id=$1", [id]))[0];
  assert.deepEqual(total, { refund: 401, base: 301, gst: 100, cost: 10000 });
  assert.equal(await scalar("select current_stock from inventory_products where id=$1", [roundingProduct]), 1);
});
await test("archived products remain valued but cannot be sold", async () => {
  await db.query("update inventory_products set status='inactive' where id=$1", [product]);
  await assert.rejects(() => sale(product, "archived", 1), /Restore this archived product/);
  const stats = await scalar("select public.inventory_dashboard_stats($1,$2)", [org, branch]);
  const expected = await scalar("select sum(current_stock*average_cost_minor)::bigint from inventory_products where deleted_at is null");
  assert.equal(stats.inventoryValueMinor, expected);
  assert.ok(stats.monthLossMinor >= 20000);
});
await test("default transaction dates are IST even with a UTC session", async () => {
  await db.exec("set time zone UTC");
  const id = await newProduct("IST", { opening_stock: 1 });
  const saleId = await sale(id, "IST-sale", 1);
  assert.equal(await scalar("select sale_date::text from inventory_sales where id=$1", [saleId]), today);
  assert.equal(await scalar("select purchase_date::text from inventory_purchases where product_id=$1", [id]), today);
});
await test("branch authorization, owner-only refunds and duplicate SKUs are enforced in SQL", async () => {
  await assert.rejects(() => scalar("select public.create_inventory_product($1,$2,$3,'wrong-branch')", [org, "99999999-9999-4999-8999-999999999999", { name: "Wrong branch", category: "other" }]), /Only an owner/);
  await newProduct("SKU A", { sku: "ABC" });
  await assert.rejects(() => newProduct("SKU B", { sku: " abc " }), /SKU is already used/);
  await db.exec("set test.owner='false'");
  const saleId = await scalar("select id from inventory_sales limit 1");
  await assert.rejects(() => refund(saleId, "staff-refund", 1, true), /Only an owner/);
  await db.exec("set test.owner='true'");
});
await test("authenticated API clients cannot bypass the ledger by updating stock", async () => {
  await db.exec("grant usage on schema public,app,auth to authenticated; grant select on inventory_products to authenticated; set role authenticated;");
  await assert.rejects(() => db.query("update inventory_products set current_stock=999 where id=$1", [product]), /permission denied/);
  await db.exec("reset role");
});
await test("unbatched expiry requires an actual expired date; future transaction dates are rejected", async () => {
  const id = await newProduct("unbatched");
  await adjustment(id, "adjustment", 0, 2, null, "found-stock");
  await assert.rejects(() => adjustment(id, "expired", 1, null, "00000000-0000-0000-0000-000000000000", "unbatched-not-expired"), /not expired/);
  await db.query("update inventory_products set expiry_date=$2 where id=$1", [id, await date(-1)]);
  await adjustment(id, "expired", 1, null, "00000000-0000-0000-0000-000000000000", "unbatched-expired");
  assert.equal(await scalar("select current_stock from inventory_products where id=$1", [id]), 1);
  await assert.rejects(async () => purchase(id, "future-receipt", 1, 100, await date(1), null), /future/);
});
await test("purchase, linked expense, sale and refund preserve the organization currency; bills can be recovered", async () => {
  await db.query("update organizations set default_currency='USD' where id=$1", [org]);
  const id = await newProduct("currency");
  const purchaseId = await purchase(id, "USD-purchase", 2, 1000, today, null, true);
  const saleId = await sale(id, "USD-sale", 1);
  const returnId = await refund(saleId, "USD-return", 1, true);
  assert.equal((await scalar("select currency from inventory_purchases where id=$1", [purchaseId])).trim(), "USD");
  assert.equal((await scalar("select currency from inventory_sales where id=$1", [saleId])).trim(), "USD");
  assert.equal((await scalar("select currency from inventory_returns where id=$1", [returnId])).trim(), "USD");
  const path = `${org}/inventory-purchases/${purchaseId}.pdf`;
  await db.query("select public.attach_inventory_receipt($1,$2,$3)", [org, purchaseId, path]);
  assert.equal(await purchase(id, "USD-purchase", 2, 1000, today, null, true, path), purchaseId);
  await assert.rejects(() => purchase(id, "USD-purchase", 2, 1000, today, null, true, "another-gym/bill.pdf"), /Invalid bill/);
  assert.equal(await scalar("select receipt_path from inventory_purchases where id=$1", [purchaseId]), path);
  assert.equal(await scalar("select receipt_path from expenses where id=(select expense_id from inventory_purchases where id=$1)", [purchaseId]), path);
  await assert.rejects(() => db.query("select public.attach_inventory_receipt($1,$2,$3)", [org, purchaseId, "another-gym/bill.pdf"]), /Invalid bill/);
});
await test("another authenticated user cannot replay someone else’s submission key", async () => {
  const owner = "33333333-3333-4333-8333-333333333333";
  const other = "44444444-4444-4444-8444-444444444444";
  await db.query("insert into auth.users(id) values($1),($2)", [owner, other]);
  await db.exec(`set test.user_id='${owner}'`);
  const id = await newProduct("author", { opening_stock: 2 });
  const saleId = await sale(id, "author-sale", 1);
  await refund(saleId, "author-return", 1, true);
  await db.exec(`set test.user_id='${other}'`);
  await assert.rejects(() => newProduct("author", { opening_stock: 2 }), /different product/);
  await assert.rejects(() => sale(id, "author-sale", 1), /different sale/);
  await assert.rejects(() => refund(saleId, "author-return", 1, true), /another return/);
  await db.exec("set test.user_id=''");
});
await test("delivered SQL matches the migration and verification confirms its security footprint", async () => {
  assert.equal(readFileSync("supabase/apply/0109_combined.sql", "utf8"), readFileSync("supabase/migrations/0109_inventory_integrity_returns_and_batches.sql", "utf8"));
  const checks = await scalar(readFileSync("supabase/apply/0109_verify.sql", "utf8"));
  assert.equal(checks.stock_update_denied, true); assert.equal(checks.cost_update_denied, true); assert.equal(checks.catalogue_edit_allowed, true); assert.equal(checks.direct_product_insert_denied, true); assert.equal(checks.sku_trigger_installed, true);
  assert.ok(checks.functions.every((routine) => routine.installed && routine.authenticated_can_execute));
});
await db.close();
console.log(`${checks} inventory SQL checks passed.`);
