import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const org = '00000000-0000-0000-0000-000000000001';
const otherOrg = '00000000-0000-0000-0000-000000000002';
const historical = '00000000-0000-0000-0000-000000000010';
const message = '00000000-0000-0000-0000-000000000011';
const delivered = '00000000-0000-0000-0000-000000000012';
const skipped = '00000000-0000-0000-0000-000000000013';
const unpaid = '00000000-0000-0000-0000-000000000014';
const rollbackMessage = '00000000-0000-0000-0000-000000000015';
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema app; create schema auth;
  create function app.is_service_role() returns boolean language sql as $$
    select current_setting('request.jwt.claim.role',true)='service_role' $$;
  create function app.current_user_org_ids() returns uuid[] language sql as $$
    select array[nullif(current_setting('test.org',true),'')::uuid] $$;
  create function app.is_owner_or_staff(uuid) returns boolean language sql as $$
    select $1=nullif(current_setting('test.org',true),'')::uuid $$;
  create table organizations(id uuid primary key);
  create table whatsapp_messages(id uuid primary key,organization_id uuid references organizations(id),
    direction text default 'outbound',status text default 'processing',
    category text default 'utility',credits_used integer default 0,meta_message_id text,
    delivered_at timestamptz,read_at timestamptz);
  create table whatsapp_credit_balances(organization_id uuid primary key references organizations(id),
    balance integer default 0 check(balance>=0),purchased_total integer default 0,
    used_total integer default 0 check(used_total>=0),updated_at timestamptz default now());
  create table whatsapp_credit_rates(category text primary key,credits_cost integer);
  create table whatsapp_credit_transactions(id uuid primary key default gen_random_uuid(),
    organization_id uuid references organizations(id),delta integer check(delta<>0),
    reason text constraint whatsapp_credit_transactions_reason_check check(reason in ('purchase','consumption','adjustment')),
    message_id uuid references whatsapp_messages(id),balance_after integer check(balance_after>=0),created_at timestamptz default now());
  create unique index whatsapp_credit_transactions_consumption_uq on whatsapp_credit_transactions(message_id)
    where reason='consumption' and message_id is not null;
  grant usage on schema app to authenticated,service_role;
  grant select,update on whatsapp_messages to authenticated;
  grant all on all tables in schema public to service_role;
  insert into organizations values('${org}'),('${otherOrg}');
  insert into whatsapp_credit_balances values('${org}',95,100,5,now()),('${otherOrg}',100,100,0,now());
  insert into whatsapp_credit_rates values('utility',5),('marketing',12);
  insert into whatsapp_messages(id,organization_id,status,credits_used) values('${historical}','${org}','failed',5);
  insert into whatsapp_credit_transactions(organization_id,delta,reason,balance_after) values('${org}',100,'purchase',100);
  insert into whatsapp_credit_transactions(organization_id,delta,reason,message_id,balance_after) values('${org}',-5,'consumption','${historical}',95);
`);
await db.exec(readFileSync(new URL('../supabase/migrations/0099_whatsapp_failed_message_credit_refunds.sql', import.meta.url),'utf8'));
const row = async (sql,args=[]) => (await db.query(sql,args)).rows[0];
const balance = async () => row('select * from whatsapp_credit_balances where organization_id=$1',[org]);
const charge = (id,category='utility',organizationId=org) => db.query('select consume_whatsapp_credits($1,$2,$3)',[organizationId,id,category]);
const status = (id,value) => db.query('update whatsapp_messages set status=$2 where id=$1',[id,value]);
const addMessage = (id,organizationId=org) => db.query('insert into whatsapp_messages(id,organization_id) values($1,$2)',[id,organizationId]);

// Historical repair and callback replays preserve the debit/refund audit trail.
assert.equal((await balance()).balance,100);
assert.equal((await balance()).used_total,0);
assert.equal((await row('select credits_used from whatsapp_messages where id=$1',[historical])).credits_used,0);
await status(historical,'failed');
assert.equal((await row("select count(*)::int n from whatsapp_credit_transactions where reason='refund'")).n,1);

await db.exec("select set_config('request.jwt.claim.role','service_role',false)");
await addMessage(message);
await charge(message);
await charge(message);
await db.query('update whatsapp_messages set meta_message_id=$2 where id=$1',[message,'wamid.first']);
assert.equal((await balance()).balance,95);
await status(message,'queued'); // Transient failure retains its existing reservation.
await db.exec(`update whatsapp_credit_balances set balance=0 where organization_id='${org}'`);
await charge(message); // Idempotency is checked before insufficient balance.
assert.equal((await balance()).balance,0);
await db.exec(`update whatsapp_credit_balances set balance=95 where organization_id='${org}'`);
await status(message,'failed');
await status(message,'failed');
await db.query('update whatsapp_messages set credits_used=5 where id=$1',[message]); // Fast callback beats send metadata.
assert.equal((await balance()).balance,100);
assert.equal((await balance()).used_total,0);
assert.equal((await row('select credits_used from whatsapp_messages where id=$1',[message])).credits_used,0);
await assert.rejects(charge(message),/Claim the failed/);

// A manual retry pays again; another failed retry refunds only its own debit.
await db.query("update whatsapp_messages set status='processing',meta_message_id=null where id=$1",[message]);
await Promise.all([charge(message),charge(message)]);
assert.equal((await balance()).balance,95);
await db.query("update whatsapp_messages set status='failed',meta_message_id='wamid.first' where id=$1",[message]);
assert.equal((await balance()).balance,95); // Old callback cannot refund the new attempt.
assert.equal((await row('select status from whatsapp_messages where id=$1',[message])).status,'processing');
await db.query("update whatsapp_messages set meta_message_id='wamid.second' where id=$1",[message]);
await status(message,'failed');
assert.equal((await balance()).balance,100);
assert.equal((await row("select count(*)::int n from whatsapp_credit_transactions where message_id=$1 and reason='refund'",[message])).n,2);
await db.query("update whatsapp_messages set status='processing',meta_message_id=null where id=$1",[message]);
await charge(message);
await status(message,'sent');
assert.equal((await balance()).balance,95);
assert.equal((await balance()).used_total,5);

// Do not refund delivery/read evidence, even if a status write clears its timestamps.
await addMessage(delivered);
await charge(delivered);
await db.query("update whatsapp_messages set status='delivered',delivered_at=now(),credits_used=5 where id=$1",[delivered]);
await db.query("update whatsapp_messages set status='failed',delivered_at=null where id=$1",[delivered]);
await status(delivered,'failed');
assert.equal((await balance()).balance,90);

await addMessage(skipped); await charge(skipped,'marketing'); await status(skipped,'skipped');
assert.equal((await balance()).balance,90);
await addMessage(unpaid); await status(unpaid,'failed');
assert.equal((await balance()).balance,90); // An uncharged failure creates no credits.
await assert.rejects(charge(message,'utility',otherOrg),/not found in this organization/);

// Owners may reserve their own credits but cannot claim provider failure to mint refunds.
await addMessage(rollbackMessage); await charge(rollbackMessage);
await db.exec(`select set_config('request.jwt.claim.role','authenticated',false);
  select set_config('test.org','${org}',false); set role authenticated;`);
await assert.rejects(status(rollbackMessage,'failed'),/Only the server/);
await assert.rejects(charge(rollbackMessage,'utility',otherOrg),/Not authorized/);
await assert.rejects(db.query('select app.refund_failed_whatsapp_message()'),/permission denied/);
await db.exec("reset role; select set_config('request.jwt.claim.role','service_role',false)");

// If ledger insertion fails, the status, balance and used_total roll back together.
await db.exec(`create function app.reject_test_refund() returns trigger language plpgsql as $$
  begin if new.reason='refund' then raise exception 'refund unavailable'; end if; return new; end $$;
  create trigger reject_test_refund before insert on whatsapp_credit_transactions for each row execute function app.reject_test_refund();`);
await assert.rejects(status(rollbackMessage,'failed'),/refund unavailable/);
assert.equal((await row('select status from whatsapp_messages where id=$1',[rollbackMessage])).status,'processing');
assert.equal((await balance()).balance,85);
await db.exec('drop trigger reject_test_refund on whatsapp_credit_transactions');
await status(rollbackMessage,'failed');
assert.equal((await balance()).balance,90);
assert.equal((await row('select sum(delta)::int n from whatsapp_credit_transactions where organization_id=$1',[org])).n,90);
assert.equal((await row("select has_function_privilege('anon','consume_whatsapp_credits(uuid,uuid,text)','execute') allowed")).allowed,false);
await db.close();
console.log('WhatsApp refund SQL: historical repair, replay, retry, insufficient balance, tenant isolation, trusted finalization, and atomic rollback passed.');
