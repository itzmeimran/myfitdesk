import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAutoPayDb, migrationSql } from './lib/autopay-db-fixture.mjs';
const db=await createAutoPayDb();
await db.exec(`create table plan_offers(id uuid primary key default gen_random_uuid(),package_id uuid,discount_minor bigint,is_enabled boolean default true,starts_at timestamptz,expires_at timestamptz);
  create or replace function plan_effective_price(p_package_id uuid) returns table(effective_price_minor bigint) language sql as $$
    select p.price_minor-coalesce((select max(discount_minor) from plan_offers o where o.package_id=p.id and is_enabled
      and (starts_at is null or starts_at<=now()) and (expires_at is null or expires_at>now())),0) from platform_packages p where p.id=p_package_id $$;
  create schema cron;
  create table cron.jobs(name text,schedule text,command text);
  create function cron.schedule(text,text,text) returns bigint language plpgsql as $$ begin insert into cron.jobs values($1,$2,$3);return 1;end $$;
  grant all on plan_offers to service_role;`);
await db.exec(migrationSql('0096_platform_autopay_price_changes.sql'));
const row=async(q,a=[]) => (await db.query(q,a)).rows[0];
const gym='00000000-0000-0000-0000-000000000001';const pkg='00000000-0000-0000-0000-000000000002';
await db.query('insert into organizations values($1)',[gym]);
await db.query(`insert into platform_packages(id,code,name,price_minor,billing_period,duration_days,razorpay_plan_test_id,recurring_period,recurring_interval,recurring_total_count)
  values($1,'pro','Pro',59900,'monthly',30,'plan_old','monthly',1,120)`,[pkg]);
let op=await row(`select (reserve_platform_autopay($1,$2,'test',null)).*`,[gym,pkg]);
await db.query(`select sync_platform_autopay($1,'sub_old','authenticated',now(),$2)`,[op.id,op.start_at]);
const trialEnd=(await row('select current_period_end from organization_subscriptions where organization_id=$1',[gym])).current_period_end;
const firstEnd=new Date(new Date(op.start_at).getTime()+31*86400000).toISOString();
await db.query(`select settle_platform_recurring_charge($1,'pay_first','inv_first','order_first',59900,'INR',$2,$3,$2,'upi')`,[op.id,op.start_at,firstEnd]);
const oldVersion=(await row(`select reserve_platform_renewal_plan($1,'test') v`,[pkg])).v;
assert.equal((await row(`select reserve_platform_renewal_plan($1,'test') v`,[pkg])).v.version,oldVersion.version);
assert.equal((await row(`select claim_platform_renewal_plan($1,$2) claimed`,[pkg,oldVersion.version])).claimed,true);
assert.equal((await row(`select claim_platform_renewal_plan($1,$2) claimed`,[pkg,oldVersion.version])).claimed,false);
await db.query(`select finish_platform_renewal_plan($1,$2,'plan_old')`,[pkg,oldVersion.version]);
const paidEnd=(await row('select current_period_end from organization_subscriptions where organization_id=$1',[gym])).current_period_end;
// Admin edits through authenticated RLS. The marking trigger works, but the
// same caller cannot invoke billing's privileged RPCs directly.
await db.exec(`grant update on platform_packages to authenticated;
  create policy test_admin_price_update on platform_packages for update to authenticated using(current_setting('test.role',true)='admin') with check(current_setting('test.role',true)='admin');
  select set_config('test.role','admin',false);set role authenticated;`);
await db.query('update platform_packages set price_minor=69900 where id=$1',[pkg]);
await assert.rejects(db.query('select prepare_platform_autopay_repricing($1)',[op.id]),/permission denied/);
await db.exec('reset role');
const newVersion=(await row(`select reserve_platform_renewal_plan($1,'test') v`,[pkg])).v;
assert.notEqual(newVersion.version,oldVersion.version);assert.equal(newVersion.amount_minor,69900);
await db.query(`select finish_platform_renewal_plan($1,$2,'plan_new')`,[pkg,newVersion.version]);
await db.query(`select finish_platform_renewal_plan($1,$2,'plan_old')`,[pkg,oldVersion.version]);
assert.equal((await row('select razorpay_plan_test_id from platform_packages')).razorpay_plan_test_id,'plan_new');
assert.equal((await row('select razorpay_plan_live_id from platform_packages')).razorpay_plan_live_id,null);
let sub=await row('select * from organization_subscriptions where organization_id=$1',[gym]);
assert.equal(sub.renewal_price_minor,69900);assert.equal(sub.renewal_price_status,'pending_cancel');
assert.equal(sub.auto_renew,false);assert.deepEqual(sub.current_period_end,paidEnd);assert.ok(new Date(paidEnd)>new Date(trialEnd));
assert.deepEqual(sub.renewal_price_effective_at,paidEnd);
const claimed=(await db.query(`select * from claim_platform_autopay_price_changes('test',4)`)).rows;
assert.equal(claimed.length,1);assert.equal((await db.query(`select * from claim_platform_autopay_price_changes('test',4)`)).rows.length,0);
assert.equal((await db.query(`select * from claim_platform_autopay_price_changes('live',4)`)).rows.length,0);
// Old authorization/delayed active webhook cannot re-enable the obsolete price.
await db.query(`select sync_platform_autopay($1,'sub_old','active',now()+interval '1 second',$2)`,[op.id,paidEnd]);
assert.equal((await row('select auto_renew from organization_subscriptions')).auto_renew,false);
// A real old-price debit racing with cancellation is recorded, not granted.
const oldFutureEnd=new Date(new Date(paidEnd).getTime()+31*86400000).toISOString();
const racing=()=>row(`select settle_platform_recurring_charge($1,'pay_old_race','inv_race','order_race',59900,'INR',$2,$3,$2,'upi') id`,[op.id,paidEnd,oldFutureEnd]);
assert.ok((await racing()).id);assert.equal((await racing()).id,null);
assert.deepEqual((await row('select current_period_end from organization_subscriptions')).current_period_end,paidEnd);
assert.equal((await row(`select pricing_review_required from platform_payments where provider_payment_id='pay_old_race'`)).pricing_review_required,true);
await db.query(`select sync_platform_autopay($1,'sub_old','cancelled',now()+interval '2 seconds',null,null,null,null,false,true)`,[op.id]);
assert.equal((await row('select renewal_price_status from organization_subscriptions')).renewal_price_status,'review_required');
await assert.rejects(db.query(`select reserve_platform_autopay($1,$2,'test',null)`,[gym,pkg]),/refund\/reconciliation/);
await assert.rejects(db.query(`insert into platform_payments(organization_id,package_id,amount_minor) values($1,$2,69900)`,[gym,pkg]),/refund\/reconciliation/);
// Only verified provider refund reconciliation may clear the real retained debit.
const racePayment=await row(`select id from platform_payments where provider_payment_id='pay_old_race'`);
await assert.rejects(db.query(`select confirm_platform_pricing_refund($1,'pay_other',59900,'INR')`,[racePayment.id]),/binding mismatch/);
await db.query(`select confirm_platform_pricing_refund($1,'pay_old_race',59900,'INR')`,[racePayment.id]);
await db.query(`select confirm_platform_pricing_refund($1,'pay_old_race',59900,'INR')`,[racePayment.id]);
assert.equal((await row(`select count(*) n from audit_log where after->>'event'='autopay.refund_confirmed'`)).n,1);
await db.query(`select sync_platform_autopay($1,'sub_old','cancelled',now()+interval '3 seconds',null,null,null,null,false,true)`,[op.id]);
assert.equal((await row('select renewal_price_status from organization_subscriptions')).renewal_price_status,'authorization_required');
await db.query(`update platform_packages set razorpay_plan_test_id='plan_new' where id=$1`,[pkg]);
const newer=await row(`select (reserve_platform_autopay($1,$2,'test',null)).*`,[gym,pkg]);
assert.equal(newer.amount_minor,69900);assert.equal(newer.provider_plan_id,'plan_new');
await db.query(`select sync_platform_autopay($1,'sub_new','authenticated',now()+interval '4 seconds',$2)`,[newer.id,newer.start_at]);
assert.equal((await row('select renewal_price_status from organization_subscriptions')).renewal_price_status,null);
assert.deepEqual((await row('select current_period_end from organization_subscriptions')).current_period_end,paidEnd);
await assert.rejects(db.query(`select settle_platform_recurring_charge($1,'pay_bad','inv_bad','order_bad',59900,'INR',$2,$3,$2,'upi')`,[newer.id,newer.start_at,oldFutureEnd]),/does not match/);
// A late debit from a replaced mandate must keep the CURRENT mandate in review
// even after current-mandate cancellation is confirmed. Check the whole ledger.
await db.query(`select settle_platform_recurring_charge($1,'pay_superseded','inv_superseded','order_superseded',59900,'INR',$2,$3,$2,'upi')`,[op.id,paidEnd,oldFutureEnd]);
await db.query(`select sync_platform_autopay($1,'sub_new','cancelled',now()+interval '5 seconds',null,null,null,null,false,true)`,[newer.id]);
assert.equal((await row('select renewal_price_status from organization_subscriptions where organization_id=$1',[gym])).renewal_price_status,'review_required');
await assert.rejects(db.query(`select reserve_platform_autopay($1,$2,'test',null)`,[gym,pkg]),/refund\/reconciliation/);
const supersededPayment=await row(`select id from platform_payments where provider_payment_id='pay_superseded'`);
await db.query(`select confirm_platform_pricing_refund($1,'pay_superseded',59900,'INR')`,[supersededPayment.id]);
await db.query(`select sync_platform_autopay($1,'sub_new','cancelled',now()+interval '6 seconds',null,null,null,null,false,true)`,[newer.id]);
assert.equal((await row('select renewal_price_status from organization_subscriptions where organization_id=$1',[gym])).renewal_price_status,'authorization_required');
// Offer expiry without a write is discovered from the actual current price.
const gym2='00000000-0000-0000-0000-000000000003';const plan='00000000-0000-0000-0000-000000000004';
await db.query('insert into organizations values($1)',[gym2]);await db.query(`insert into plans values($1,'active',true)`,[plan]);
await db.query(`update platform_packages set plan_id=$1 where id=$2`,[plan,pkg]);
await db.query(`insert into plan_offers(package_id,discount_minor,expires_at) values($1,10000,now()+interval '1 day')`,[pkg]);
const offered=await row(`select (reserve_platform_autopay($1,$2,'test',null)).*`,[gym2,pkg]);assert.equal(offered.amount_minor,59900);
await db.query(`select sync_platform_autopay($1,'sub_offer','authenticated',now(),$2)`,[offered.id,offered.start_at]);
await db.exec('alter table plan_offers disable trigger platform_offer_autopay_price_changes');
await db.exec(`update plan_offers set expires_at=now()-interval '1 day'`);
await db.exec('alter table plan_offers enable trigger platform_offer_autopay_price_changes');
await db.exec(`update platform_billing_operations set price_change_started_at=null`);
const expiry=(await db.query(`select * from claim_platform_autopay_price_changes('test',4)`)).rows.find(x=>x.id===offered.id);
assert.equal(expiry.price_change_amount_minor,69900);
assert.equal((await row(`select count(*) n from cron.jobs where name='reconcile-platform-autopay-prices' and schedule='* * * * *'`)).n,1);
// Delayed webhook for money already captured before the edit preserves its paid
// period and defers the new price to that period's end.
const lateGym='00000000-0000-0000-0000-000000000005';const latePkg='00000000-0000-0000-0000-000000000006';
await db.query('insert into organizations values($1)',[lateGym]);
await db.query(`update organization_subscriptions set current_period_start=now()-interval '40 days',current_period_end=now()-interval '1 day' where organization_id=$1`,[lateGym]);
await db.query(`insert into platform_packages(id,code,name,price_minor,billing_period,duration_days,razorpay_plan_test_id,recurring_period,recurring_interval,recurring_total_count)
  values($1,'late','Pro',59900,'monthly',30,'plan_late','monthly',1,120)`,[latePkg]);
const lateOp=await row(`select (reserve_platform_autopay($1,$2,'test',null)).*`,[lateGym,latePkg]);
await db.query(`update platform_billing_operations set start_at=now()-interval '35 days' where id=$1`,[lateOp.id]);
await db.query(`select sync_platform_autopay($1,'sub_late','active',now(),null)`,[lateOp.id]);
await db.query(`update platform_packages set price_minor=79900 where id=$1`,[latePkg]);
await db.query(`select settle_platform_recurring_charge($1,'pay_prior_edit','inv_prior','order_prior',59900,'INR',now()-interval '1 day',now()+interval '30 days',now()-interval '1 hour','upi')`,[lateOp.id]);
assert.equal((await row(`select pricing_review_required from platform_payments where provider_payment_id='pay_prior_edit'`)).pricing_review_required,false);
const honored=await row(`select current_period_end,renewal_price_effective_at from organization_subscriptions where organization_id=$1`,[lateGym]);
assert.deepEqual(honored.current_period_end,honored.renewal_price_effective_at);
// Reproduce the DEV role-level failure: BYPASSRLS does not grant private-schema
// lookup rights. Only migration 0098 grants the actual service role USAGE.
await db.exec('set role service_role');
assert.equal((await row(`select has_schema_privilege(current_user,'app','USAGE') allowed`)).allowed,false);
// Use a fresh qualified lookup: earlier superuser calls can leave the inner
// function's lookup cached in this same-session database test.
await assert.rejects(db.query(`select * from app.platform_renewal_price($1)`,[pkg]),/permission denied for schema app/);
await db.exec('reset role');
await db.exec(migrationSql('0098_platform_autopay_service_schema_permissions.sql'));
await db.exec('set role service_role');
assert.equal((await row(`select has_schema_privilege(current_user,'app','USAGE') allowed`)).allowed,true);
assert.equal((await row(`select reserve_platform_renewal_plan($1,'test') v`,[pkg])).v.environment,'test');
await db.exec('reset role');
// Verify the exact delivered DEV configuration on a fresh catalogue: supported
// durations become selectable, custom terms stay manual, repeat runs preserve
// operator-selected counts and paid access dates.
const setupSql=fs.readFileSync(new URL('../supabase/apply/0095_0097_dev_enable_autopay.sql',import.meta.url),'utf8');
for(const duration of [30,90,180,365]) await db.query(`insert into platform_packages(code,name,price_minor,billing_period,duration_days)
  values($1,'Setup verification',$2,'monthly',$3)`,['setup_'+duration,duration===180?359400:59900,duration]);
const halfPackage=await row(`select * from platform_packages where code='setup_180'`);
await assert.rejects(db.query(`update platform_packages set recurring_period='monthly',recurring_interval=6,recurring_total_count=20 where id=$1`,[halfPackage.id]),/recurring_cycle_supported/);
await db.exec(migrationSql('0097_platform_autopay_half_yearly.sql'));
await db.exec(setupSql);
const setupRows=(await db.query(`select duration_days,recurring_total_count from platform_packages where code like 'setup_%' order by duration_days`)).rows;
assert.deepEqual(setupRows.map(x=>x.recurring_total_count),[120,40,20,10]);
await db.exec(`update platform_packages set recurring_total_count=7 where code='setup_90'`);
await db.exec(setupSql);
assert.equal((await row(`select recurring_total_count from platform_packages where code='setup_90'`)).recurring_total_count,7);
assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[gym])).current_period_end,paidEnd);
// Half-yearly setup reserves one full six-month price, preserves trial access
// on authentication, and settles the actual provider period exactly once.
const halfGym='00000000-0000-0000-0000-000000000009';
await db.query('insert into organizations values($1)',[halfGym]);
const halfTrial=await row('select * from organization_subscriptions where organization_id=$1',[halfGym]);
const halfVersion=(await row(`select reserve_platform_renewal_plan($1,'test') v`,[halfPackage.id])).v;
assert.equal(halfVersion.period,'monthly');assert.equal(halfVersion.interval,6);assert.equal(halfVersion.amount_minor,359400);
await db.query(`select finish_platform_renewal_plan($1,$2,'plan_half')`,[halfPackage.id,halfVersion.version]);
const halfOp=await row(`select (reserve_platform_autopay($1,$2,'test',null)).*`,[halfGym,halfPackage.id]);
assert.equal(halfOp.amount_minor,359400);
await db.query(`select sync_platform_autopay($1,'sub_half','authenticated',now(),$2)`,[halfOp.id,halfOp.start_at]);
assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[halfGym])).current_period_end,halfTrial.current_period_end);
const halfCharge=()=>row(`select settle_platform_recurring_charge($1,'pay_half','inv_half','order_half',359400,'INR',$2::timestamptz,$2::timestamptz+interval '6 months',$2::timestamptz,'upi') id`,[halfOp.id,halfOp.start_at]);
assert.ok((await halfCharge()).id);assert.equal((await halfCharge()).id,null);
const halfPaid=await row(`select period_end,amount_minor from platform_payments where provider_payment_id='pay_half'`);
assert.equal(halfPaid.amount_minor,359400);
assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[halfGym])).current_period_end,halfPaid.period_end);
await db.query(`update platform_packages set price_minor=459400 where id=$1`,[halfPackage.id]);
const halfNewVersion=(await row(`select reserve_platform_renewal_plan($1,'test') v`,[halfPackage.id])).v;
assert.equal(halfNewVersion.interval,6);assert.equal(halfNewVersion.amount_minor,459400);
assert.equal((await row('select renewal_price_status from organization_subscriptions where organization_id=$1',[halfGym])).renewal_price_status,'pending_cancel');
await db.close();
console.log('AutoPay pricing PostgreSQL: admin price marking, paid-period preservation, leases, environment scope, obsolete-debit review, no double collection, new-price replacement and timed offer expiry passed.');
