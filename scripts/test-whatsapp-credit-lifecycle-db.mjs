import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const gym = "00000000-0000-0000-0000-000000000001";
const other = "00000000-0000-0000-0000-000000000002";
const missing = "00000000-0000-0000-0000-000000000003";
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema app;
  create function app.current_user_org_ids() returns uuid[] language sql as $$
    select case when current_setting('test.active', true) = 'true'
      then array[nullif(current_setting('test.org', true), '')::uuid]
      else '{}'::uuid[] end $$;
  create function app.is_service_role() returns boolean language sql as $$ select true $$;
  create function app.is_owner_or_staff(uuid) returns boolean language sql as $$ select true $$;
  grant usage on schema app to authenticated;
  create table whatsapp_credit_balances (organization_id uuid primary key,
    balance integer not null default 0, purchased_total integer not null default 0, used_total integer not null default 0, updated_at timestamptz default now());
  alter table whatsapp_credit_balances enable row level security;
  create policy whatsapp_credit_balances_select on whatsapp_credit_balances
    for select to authenticated using (false);
  grant select on whatsapp_credit_balances to authenticated;
  create table whatsapp_integrations (organization_id uuid primary key,
    auto_notifications_enabled boolean default false, receipt_enabled boolean default true,
    expiry_reminder_enabled boolean default true);
  create table owner_whatsapp_automation_settings (organization_id uuid primary key,
    low_credit_thresholds integer[] default array[100,50,20,0]);
  create table whatsapp_messages (id uuid primary key, organization_id uuid, origin text,
    direction text default 'outbound', status text default 'processing');
  create table whatsapp_credit_transactions (organization_id uuid, message_id uuid, reason text,
    id uuid default gen_random_uuid(), delta integer, balance_after integer, refunded_transaction_id uuid);
  create table whatsapp_credit_rates (category text primary key, credits_cost integer);
  insert into whatsapp_credit_rates values ('utility',5);
  create publication supabase_realtime;
  insert into whatsapp_credit_balances(organization_id,balance,purchased_total,used_total) values ('${gym}',50,0,450),('${other}',0,100,100);
  insert into whatsapp_integrations values ('${gym}',true,true,true),('${other}',true,true,true),('${missing}',true,true,true);
  insert into owner_whatsapp_automation_settings(organization_id) values ('${gym}');
`);
await db.exec(readFileSync(new URL("../supabase/migrations/0103_whatsapp_overview_credit_reminders.sql", import.meta.url), "utf8"));
const refundMigration = readFileSync(new URL("../supabase/migrations/0099_whatsapp_failed_message_credit_refunds.sql", import.meta.url), "utf8");
const consumeFunction = refundMigration.slice(refundMigration.indexOf("create or replace function public.consume_whatsapp_credits("), refundMigration.indexOf("create or replace function app.refund_failed_whatsapp_message()"));
await db.exec(consumeFunction);
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const setting = async (org = gym) => (await rows("select * from whatsapp_integrations where organization_id=$1", [org]))[0];
assert.equal((await setting(other)).auto_notifications_enabled, false);
assert.equal((await setting(missing)).auto_notifications_enabled, false);
assert.deepEqual((await rows("select low_credit_thresholds from owner_whatsapp_automation_settings"))[0].low_credit_thresholds, [50,20,0]);

// Zero turns off only the master, and credit grants do not silently resume it.
await db.query("update whatsapp_credit_balances set balance=0,used_total=500 where organization_id=$1", [gym]);
assert.deepEqual(await setting(), { organization_id: gym, auto_notifications_enabled: false, receipt_enabled: true, expiry_reminder_enabled: true });
await assert.rejects(db.query("update whatsapp_integrations set auto_notifications_enabled=true where organization_id=$1", [gym]), /Add WhatsApp credits/);
await assert.rejects(db.query("insert into whatsapp_integrations(organization_id,auto_notifications_enabled) values ($1,true)", ["00000000-0000-0000-0000-000000000004"]), /Add WhatsApp credits/);
await db.query("update whatsapp_credit_balances set balance=100 where organization_id=$1", [gym]);
assert.equal((await setting()).auto_notifications_enabled, false);
const autoMessage = "00000000-0000-0000-0000-000000000005";
const manualMessage = "00000000-0000-0000-0000-000000000006";
await db.query("insert into whatsapp_messages(id,organization_id,origin) values ($1,$2,'auto_receipt'),($3,$2,'bulk')", [autoMessage, gym, manualMessage]);
await assert.rejects(db.query("insert into whatsapp_credit_transactions(organization_id,message_id,reason) values ($1,$2,'consumption')", [gym, autoMessage]), /WhatsApp automation is off/);
await db.query("insert into whatsapp_credit_transactions(organization_id,message_id,reason) values ($1,$2,'consumption')", [gym, manualMessage]);
await db.query("update whatsapp_integrations set auto_notifications_enabled=true where organization_id=$1", [gym]);
assert.equal((await setting()).auto_notifications_enabled, true);
await db.query("insert into whatsapp_credit_transactions(organization_id,message_id,reason) values ($1,$2,'consumption')", [gym, autoMessage]);

// Failure rolls the wallet change and automatic pause back together.
await db.exec("begin");
await db.query("update whatsapp_credit_balances set balance=0 where organization_id=$1", [gym]);
assert.equal((await setting()).auto_notifications_enabled, false);
await db.exec("rollback");
assert.equal((await setting()).auto_notifications_enabled, true);

// The final paid message and its retries succeed; uncharged automatic jobs
// do not silently resume after a refill while the master remains off.
const finalMessage = "00000000-0000-0000-0000-000000000007";
const pendingMessage = "00000000-0000-0000-0000-000000000008";
await db.query("insert into whatsapp_messages(id,organization_id,origin) values ($1,$3,'auto_receipt'),($2,$3,'cron_reminder')", [finalMessage, pendingMessage, gym]);
await db.query("update whatsapp_credit_balances set balance=5 where organization_id=$1", [gym]);
await db.query("select consume_whatsapp_credits($1,$2,'utility')", [gym, finalMessage]);
assert.equal((await setting()).auto_notifications_enabled, false);
await db.query("select consume_whatsapp_credits($1,$2,'utility')", [gym, finalMessage]);
assert.equal((await rows("select count(*)::int n from whatsapp_credit_transactions where message_id=$1", [finalMessage]))[0].n, 1);
await db.query("update whatsapp_credit_balances set balance=100 where organization_id=$1", [gym]);
await assert.rejects(db.query("select consume_whatsapp_credits($1,$2,'utility')", [gym, pendingMessage]), /WhatsApp automation is off/);
assert.equal((await rows("select balance from whatsapp_credit_balances where organization_id=$1", [gym]))[0].balance, 100);
await db.query("update whatsapp_integrations set auto_notifications_enabled=true where organization_id=$1", [gym]);
await db.query("select consume_whatsapp_credits($1,$2,'utility')", [gym, pendingMessage]);
assert.equal((await rows("select balance from whatsapp_credit_balances where organization_id=$1", [gym]))[0].balance, 95);

// Any active team role can read its wallet; disabled users and other gyms cannot.
await db.exec(`select set_config('test.org','${gym}',false); select set_config('test.active','true',false); set role authenticated;`);
assert.deepEqual((await rows("select organization_id from whatsapp_credit_balances")).map(r => r.organization_id), [gym]);
await db.exec("select set_config('test.active','false',false)");
assert.equal((await rows("select * from whatsapp_credit_balances")).length, 0);
await db.exec("reset role");
for (const fn of ["pause_whatsapp_automation_without_credits", "require_whatsapp_credits_for_automation", "require_enabled_automation_for_whatsapp_debit"]) {
  assert.equal((await rows(`select has_function_privilege('authenticated','app.${fn}()','execute') allowed`))[0].allowed, false);
  assert.equal((await rows(`select has_function_privilege('anon','app.${fn}()','execute') allowed`))[0].allowed, false);
}
const published = (await rows("select tablename from pg_publication_tables where pubname='supabase_realtime'")).map(r => r.tablename);
assert.ok(published.includes("whatsapp_credit_balances"));
assert.ok(published.includes("whatsapp_integrations"));
await db.close();
console.log("WhatsApp credit lifecycle SQL passed: zero-credit shutdown, enable guard, grant/manual resume, rollback, tenant isolation and private trigger permissions.");
