import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// Product-sale invoices (migration 0110) against a real Postgres, applied on top
// of a database that already holds legacy single-line sales so the backfill is
// exercised for real, not assumed.
const db = new PGlite();
const org = "11111111-1111-4111-8111-111111111111";
const branch = "22222222-2222-4222-8222-222222222222";
const member = "33333333-3333-4333-8333-333333333333";
let checks = 0;
async function test(name, run) { await run(); checks++; console.log(`PASS ${name}`); }
await db.exec(`
  create schema auth; create schema app; create role anon; create role authenticated; create role service_role;
  create table auth.users(id uuid primary key);
  create table public.organizations(id uuid primary key, default_currency char(3), default_timezone text default 'Asia/Kolkata');
  create table public.branches(id uuid, organization_id uuid, unique(id,organization_id));
  create table public.members(id uuid, organization_id uuid, branch_id uuid, deleted_at timestamptz,
    first_name text, last_name text, member_code text, phone_e164 text, unique(id,organization_id));
  create table public.recurring_expenses(id uuid primary key);
  create table public.document_sequences(organization_id uuid not null, branch_id uuid not null, doc_type text not null,
    period_key text not null default 'ALL', prefix text not null, next_value bigint not null default 1, padding smallint not null default 4,
    primary key (organization_id, branch_id, doc_type, period_key));
  create function auth.uid() returns uuid language sql as 'select nullif(current_setting(''test.user_id'',true),'''')::uuid';
  create function app.current_user_org_ids() returns uuid[] language sql as 'select array[''${org}''::uuid]';
  create function app.current_user_branch_ids() returns uuid[] language sql as 'select array[''${branch}''::uuid]';
  create function app.is_owner(uuid) returns boolean language sql as 'select coalesce(current_setting(''test.owner'',true),''true'')::boolean';
  create function app.is_owner_or_staff(uuid) returns boolean language sql as 'select true';
  create function app.set_updated_at() returns trigger language plpgsql as 'begin new.updated_at=now(); return new; end';
  insert into public.organizations values('${org}','INR','Asia/Kolkata'); insert into public.branches values('${branch}','${org}');
  insert into public.members values('${member}','${org}','${branch}',null,'Rohan','Mehta','MEM-1004','+919876511220');
`);
const baseline = readFileSync("supabase/migrations/0058_inventory_expenses_gst_leads.sql", "utf8");
await db.exec(baseline.slice(baseline.indexOf("create table public.inventory_products"), baseline.indexOf("-- 3. Expenses")).replace(/-- ─[^\n]*\n/g, ""));
await db.exec(baseline.slice(baseline.indexOf("create table public.expenses ("), baseline.indexOf("create index expenses_branch_date_idx")));
await db.exec("alter table public.inventory_products add deleted_at timestamptz, add image_path text;");
await db.exec(readFileSync("supabase/migrations/0081_inventory_reliability_and_batches.sql", "utf8"));
await db.exec(readFileSync("supabase/migrations/0109_inventory_integrity_returns_and_batches.sql", "utf8"));

const rows = async (sql, values = []) => (await db.query(sql, values)).rows;
const scalar = async (sql, values = []) => Object.values((await rows(sql, values))[0])[0];
const year = await scalar("select to_char(timezone('Asia/Kolkata', now()), 'YYYY')");
const newProduct = (key, stock, price = 20000) => scalar("select public.create_inventory_product($1,$2,$3,$4)", [org, branch, {
  name: key, category: "supplements", purchase_price_minor: 10000, selling_price_minor: price, opening_stock: stock,
}, key]);
const legacySale = (product, key, qty, memberId = null) => scalar(
  "select public.record_inventory_sale($1,$2,$3,$4,$5,20000,0,null,'cash',null,null,$6)", [org, branch, product, memberId, qty, key]);
const stock = (id) => scalar("select current_stock from inventory_products where id=$1", [id]);

const A = await newProduct("Whey Protein 1 kg", 10);
const B = await newProduct("Shaker bottle", 5, 30000);
await legacySale(A, "legacy-1", 2, member);
await legacySale(B, "legacy-2", 1);

await db.exec(readFileSync("supabase/migrations/0110_inventory_sale_invoices.sql", "utf8"));

const invoice = (lines, key, extra = {}) => scalar(
  "select public.record_inventory_invoice($1,$2,$3,$4,$5,$6,null,$7,$8::jsonb,$9)",
  [org, branch, extra.member ?? null, extra.name ?? null, extra.phone ?? null, extra.method ?? "upi", extra.notes ?? null, JSON.stringify(lines), key]);
const line = (product_id, quantity, unit_price_minor = 20000, discount_minor = 0, gst_percent = null) =>
  ({ product_id, quantity, unit_price_minor, discount_minor, gst_percent });

await test("backfill gives every existing sale its own invoice, numbered oldest first", async () => {
  const backfilled = await rows(`select s.id sale, i.invoice_number n, i.total_minor::int total, s.final_amount_minor::int final, i.customer_name name, i.customer_code code, i.customer_phone phone
    from inventory_sales s join inventory_invoices i on i.id = s.invoice_id order by i.invoice_number`);
  assert.equal(backfilled.length, 2);
  assert.deepEqual(backfilled.map((r) => r.n), [`INV-${year}-0001`, `INV-${year}-0002`]);
  assert.ok(backfilled.every((r) => r.total === r.final));
  assert.deepEqual([backfilled[0].name, backfilled[0].code, backfilled[0].phone], ["Rohan Mehta", "MEM-1004", "+919876511220"]);
  assert.equal(backfilled[1].name, null);
  assert.equal(await scalar("select count(*)::int from inventory_sales where invoice_id is null"), 0);
});

let first;
await test("a multi-product sale is one invoice whose totals are the sum of its lines", async () => {
  first = await invoice([line(A, 3, 20000, 1000, 18), line(B, 1, 30000)], "cart-1", { member, method: "upi" });
  const header = (await rows("select * from inventory_invoices where id=$1", [first]))[0];
  assert.equal(header.invoice_number, `INV-${year}-0003`);
  const sales = await rows("select quantity, final_amount_minor::int total from inventory_sales where invoice_id=$1 order by created_at, id", [first]);
  assert.equal(sales.length, 2);
  // 3 x 20000 - 1000 = 59000 base, 18% GST = 10620, so 69620; plus 30000
  assert.equal(sales[0].total, 69620);
  assert.equal(Number(header.total_minor), 69620 + 30000);
  assert.equal(Number(header.subtotal_minor), 60000 + 30000);
  assert.equal(Number(header.discount_minor), 1000);
  assert.equal(Number(header.gst_amount_minor), 10620);
  assert.equal(header.customer_name, "Rohan Mehta");
  assert.equal(await stock(A), 10 - 2 - 3);
  assert.equal(await stock(B), 5 - 1 - 1);
});

await test("a replayed submission returns the same invoice and takes no extra stock; a changed one is refused", async () => {
  const before = await stock(A);
  assert.equal(await invoice([line(A, 3, 20000, 1000, 18), line(B, 1, 30000)], "cart-1", { member, method: "upi" }), first);
  assert.equal(await stock(A), before);
  assert.equal(await scalar("select count(*)::int from inventory_invoices"), 3);
  await assert.rejects(() => invoice([line(A, 1)], "cart-1", { member, method: "upi" }), /different sale/);
});

await test("one failing line rolls the whole sale back and hands its invoice number to the next sale", async () => {
  const beforeA = await stock(A), beforeB = await stock(B);
  await assert.rejects(() => invoice([line(A, 1), line(B, 999)], "cart-bad"), /available/);
  assert.equal(await stock(A), beforeA);
  assert.equal(await stock(B), beforeB);
  assert.equal(await scalar("select count(*)::int from inventory_invoices where idempotency_key='cart-bad'"), 0);
  const next = await invoice([line(A, 1)], "cart-2", { name: "Walk-in Asha", phone: "+919800000001" });
  assert.equal(await scalar("select invoice_number from inventory_invoices where id=$1", [next]), `INV-${year}-0004`);
  assert.equal(await scalar("select customer_phone from inventory_invoices where id=$1", [next]), "+919800000001");
});

await test("the same product on two lines is checked against stock as it is drawn down", async () => {
  const id = await newProduct("Two lines", 3);
  await assert.rejects(() => invoice([line(id, 2), line(id, 2)], "dupe-over"), /available/);
  assert.equal(await stock(id), 3);
  await invoice([line(id, 2), line(id, 1)], "dupe-ok");
  assert.equal(await stock(id), 0);
});

await test("bad input is refused before anything is written", async () => {
  await assert.rejects(() => invoice([], "empty"), /at least one product/);
  await assert.rejects(() => invoice([line(A, 1)], "bad-phone", { phone: "98-ab" }), /valid customer phone/);
  await assert.rejects(() => invoice([line(A, 1)], "bad-method", { method: "barter" }), /payment method/);
  await assert.rejects(() => invoice([line(A, 1)], "ghost", { member: "99999999-9999-4999-8999-999999999999" }), /member from this branch/);
  assert.equal(await scalar("select count(*)::int from inventory_invoices where idempotency_key in ('empty','bad-phone','bad-method','ghost')"), 0);
});

await test("returns still work against one line of an invoice", async () => {
  const saleId = await scalar("select id from inventory_sales where invoice_id=$1 and product_id=$2", [first, B]);
  const before = await stock(B);
  await scalar("select public.record_inventory_return($1,$2,1,true,'upi','Customer return','ret-1')", [org, saleId]);
  assert.equal(await stock(B), before + 1);
  assert.equal(await scalar("select count(*)::int from inventory_sales where invoice_id=$1", [first]), 2);
});

await test("the invoice function is not callable by anon, and invoices have no client write path", async () => {
  assert.equal(await scalar("select has_function_privilege('anon','public.record_inventory_invoice(uuid,uuid,uuid,text,text,text,date,text,jsonb,text)','execute')"), false);
  assert.equal(await scalar("select has_function_privilege('authenticated','public.record_inventory_invoice(uuid,uuid,uuid,text,text,text,date,text,jsonb,text)','execute')"), true);
  assert.equal(await scalar("select has_function_privilege('authenticated','app.next_product_invoice_number(uuid,uuid,text)','execute')"), false);
  assert.equal(await scalar("select count(*)::int from pg_policies where tablename='inventory_invoices' and cmd <> 'SELECT'"), 0);
});

// ── Migration 0111: automatic WhatsApp delivery of an invoice ───────────────
// Only the pieces 0111 touches exist in this shim, shaped like production's
// (origin check from the owner-automation migration, org-scoped composite keys).
await db.exec(`
  create table public.whatsapp_integrations (organization_id uuid primary key, auto_notifications_enabled boolean not null default false);
  insert into public.whatsapp_integrations values ('${org}', true);
  create table public.whatsapp_messages (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null,
    origin text not null default 'single',
    status text not null default 'queued',
    payment_id uuid,
    unique (id, organization_id)
  );
  alter table public.whatsapp_messages add constraint whatsapp_messages_origin_check
    check (origin in ('single','bulk','cron_reminder','auto_receipt','owner_notification','webhook_inbound'));
`);
await db.exec(readFileSync("supabase/migrations/0111_whatsapp_inventory_invoice_delivery.sql", "utf8"));
const queueInvoiceMessage = (invoice, status = "processing") => db.query(
  "insert into whatsapp_messages (organization_id, origin, status, invoice_id) values ($1,'auto_invoice',$2,$3)", [org, status, invoice]);

await test("0111: one automatic WhatsApp message per invoice; a skipped one frees the key", async () => {
  await queueInvoiceMessage(first);
  await assert.rejects(() => queueInvoiceMessage(first, "queued"), /whatsapp_messages_auto_invoice_uq/);
  await db.query("update whatsapp_messages set status='skipped' where invoice_id=$1", [first]);
  await queueInvoiceMessage(first);
  assert.equal(await scalar("select count(*)::int from whatsapp_messages where invoice_id=$1", [first]), 2);
});

await test("0111: a message can only point at a real invoice of its own organization", async () => {
  await assert.rejects(() => queueInvoiceMessage("99999999-9999-4999-8999-999999999999"), /whatsapp_messages_invoice_fk/);
  await assert.rejects(
    () => db.query("insert into whatsapp_messages (organization_id, origin, invoice_id) values ('44444444-4444-4444-8444-444444444444','auto_invoice',$1)", [first]),
    /whatsapp_messages_invoice_fk/,
  );
});

await test("0111: the origin list keeps every earlier value and adds auto_invoice; the new switch defaults on", async () => {
  for (const origin of ["single", "bulk", "cron_reminder", "auto_receipt", "owner_notification", "webhook_inbound"]) {
    await db.query("insert into whatsapp_messages (organization_id, origin) values ($1,$2)", [org, origin]);
  }
  await assert.rejects(() => db.query("insert into whatsapp_messages (organization_id, origin) values ($1,'auto_whatever')", [org]), /origin_check/);
  assert.equal(await scalar("select invoice_enabled from whatsapp_integrations where organization_id=$1", [org]), true);
});

await test("the paste-ready apply scripts are the migrations, and both verify scripts read all PASS", async () => {
  for (const n of ["0110_sale_invoices", "0111_whatsapp_inventory_invoice_delivery"].map((name) => name)) {
    const file = n.startsWith("0110") ? "0110_inventory_sale_invoices" : n;
    const migration = readFileSync(`supabase/migrations/${file}.sql`, "utf8");
    const combined = readFileSync(`supabase/apply/${file.slice(0, 4)}_combined.sql`, "utf8");
    assert.equal(combined, migration, `${file.slice(0, 4)}_combined.sql must be the migration, unchanged`);
  }
  for (const file of ["0110_verify", "0111_verify"]) {
    const results = await db.exec(readFileSync(`supabase/apply/${file}.sql`, "utf8"));
    const table = results.find((r) => r.fields?.some((f) => f.name === "result"));
    assert.ok(table && table.rows.length >= 6, `${file} should return its PASS/FAIL table`);
    const failing = table.rows.filter((r) => r.result !== "PASS").map((r) => r.check_name);
    assert.deepEqual(failing, [], `${file} has failing checks`);
  }
});

console.log(`\n${checks}/${checks} inventory invoice checks passed`);
