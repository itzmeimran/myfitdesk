import assert from 'node:assert/strict';
import { createAutoPayDb, migrationSql as sql } from './lib/autopay-db-fixture.mjs';
const db = await createAutoPayDb();
// Reuse the REAL existing queue function/index: duplicate SaaS receipt jobs
// cannot create a second WhatsApp message after a webhook replay.
await db.exec(`create function app.is_service_role() returns boolean language sql as $$ select true $$;
  create table whatsapp_messages(id uuid primary key default gen_random_uuid(),organization_id uuid,recipient_user_id uuid,
    recipient_role text,phone_number_e164 text,template_name text,message_type text,direction text,status text,category text,origin text,
    notification_type text,scheduled_for timestamptz,idempotency_key text,payload jsonb,deep_link text,web_fallback_url text,max_attempts integer);
  create unique index whatsapp_messages_owner_idempotency_uq on whatsapp_messages(organization_id,idempotency_key)
    where origin='owner_notification' and idempotency_key is not null;`);
const ownerMigration=sql('20260927074316_owner_whatsapp_automation.sql');
await db.exec(ownerMigration.slice(ownerMigration.indexOf('create or replace function public.enqueue_owner_whatsapp_notifications'),
  ownerMigration.indexOf('-- Per-gym owner automation preferences.')));
const orgA='00000000-0000-0000-0000-000000000001'; const orgB='00000000-0000-0000-0000-000000000002';
const owner='00000000-0000-0000-0000-000000000003'; const pkg='00000000-0000-0000-0000-000000000004';
await db.query('insert into auth.users values($1)',[owner]);
await db.query('insert into organizations values($1),($2)',[orgA,orgB]);
await db.query('insert into owner_whatsapp_automation_settings(organization_id) values($1)',[orgA]);
assert.equal((await db.query('select saas_receipts_enabled from owner_whatsapp_automation_settings')).rows[0].saas_receipts_enabled,false);
const receiptJob=JSON.stringify([{organization_id:orgA,recipient_user_id:owner,phone_number_e164:'+919876543210',
  template_name:'platform_purchase_confirmation',notification_type:'saas_subscription_receipt',scheduled_for:new Date().toISOString(),
  idempotency_key:'saas_receipt:payment-test',payload:{platformPaymentId:'payment-test'},deep_link:'https://dev.myfitdesk.app/dashboard/billing',
  web_fallback_url:'https://dev.myfitdesk.app/dashboard/billing'}]);
assert.equal((await db.query('select enqueue_owner_whatsapp_notifications($1) n',[receiptJob])).rows[0].n,1);
assert.equal((await db.query('select enqueue_owner_whatsapp_notifications($1) n',[receiptJob])).rows[0].n,0);
assert.equal((await db.query('select recipient_role,origin from whatsapp_messages')).rows[0].recipient_role,'owner');
await db.query(`insert into platform_packages(id,code,name,price_minor,billing_period,duration_days,razorpay_plan_test_id,recurring_period,recurring_interval,recurring_total_count)
  values($1,'pro','Pro',59900,'monthly',30,'plan_test','monthly',1,120)`,[pkg]);
await db.exec('alter table platform_packages drop constraint platform_packages_billing_period_check');
for (const [number,period,interval,label,days] of [[5,'monthly',3,'quarterly',90],[6,'yearly',1,'yearly',365]]) {
  const id=`00000000-0000-0000-0000-00000000000${number}`;
  const gym=`00000000-0000-0000-0000-00000000001${number}`;
  await db.query('insert into organizations values($1)',[gym]);
  await db.query(`insert into platform_packages(id,code,name,price_minor,billing_period,duration_days,razorpay_plan_test_id,recurring_period,recurring_interval,recurring_total_count)
    values($1,$2,'Pro',59900,$2,$3,$4,$5,$6,12)`,[id,label,days,`plan_${label}`,period,interval]);
  const configured=(await db.query('select (reserve_platform_autopay($1,$2,$3,$4)).*',[gym,id,'test',owner])).rows[0];
  assert.equal(configured.provider_plan_id,`plan_${label}`);
}
await assert.rejects(db.query('update platform_packages set recurring_interval=4 where id=$1',[pkg]),/recurring_cycle_supported/);
await assert.rejects(db.query('update platform_packages set recurring_interval=null where id=$1',[pkg]),/recurring_cycle_supported/);
const row = async (query,args=[]) => (await db.query(query,args)).rows[0];
const initial=await row('select * from organization_subscriptions where organization_id=$1',[orgA]);
assert.equal(initial.status,'trialing'); assert.equal(initial.auto_renew,false);
assert.ok(Math.abs((new Date(initial.current_period_end)-new Date(initial.current_period_start))/86400000-14)<0.0001);
const reserve=()=>row('select (reserve_platform_autopay($1,$2,$3,$4)).*',[orgA,pkg,'test',owner]);
const op=await reserve(); assert.equal((await reserve()).id,op.id);
assert.equal(new Set((await Promise.all(Array.from({length:10},reserve))).map((r)=>r.id)).size,1);
assert.ok(new Date(op.start_at)>=new Date(initial.current_period_end));
await assert.rejects(db.query('update organization_subscriptions set current_period_end=current_period_end+interval \'7 days\' where organization_id=$1',[orgA]),/Cancel and reconcile/);
await assert.rejects(db.query(`insert into platform_payments(organization_id,package_id,amount_minor,status) values($1,$2,59900,'created')`,[orgA,pkg]),/Stop AutoPay/);
await db.query(`update platform_billing_operations set state='submitted' where id=$1`,[op.id]);
const now=new Date().toISOString();
const sync=(status,observed=now,reconciled=false,atEnd=false)=>db.query(`select sync_platform_autopay($1,'sub_test',$2,$3,$4,null,null,null,$5,$6)`,[op.id,status,observed,op.start_at,atEnd,reconciled]);
await sync('authenticated');
const trial=await row('select * from organization_subscriptions where organization_id=$1',[orgA]);
assert.equal(trial.status,'trialing');assert.deepEqual(trial.current_period_end,initial.current_period_end);
await sync('active');assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[orgA])).current_period_end,initial.current_period_end);
const start=new Date(op.start_at).toISOString(); const end=new Date(new Date(start).getTime()+31*86400000).toISOString();
const charge=(id='pay_test',s=start,e=end,amount=59900)=>row(`select settle_platform_recurring_charge($1,$2,'inv_test',$3,$4,'INR',$5,$6,$5,'upi') as id`,[op.id,id,`order_${id}`,amount,s,e]);
await assert.rejects(charge('pay_tampered',start,end,1),/does not match/);
await assert.rejects(charge('pay_early',new Date(new Date(start).getTime()-86400000).toISOString(),end),/does not match/);
// Rollback injection: no paid row, invoice or entitlement survives a failed audit.
await db.exec(`create function app.fail_audit_test() returns trigger language plpgsql as $$ begin raise exception 'Injected audit failure'; end $$;
 create trigger fail_audit_test before insert on audit_log for each row execute function app.fail_audit_test();`);
await assert.rejects(charge(),/Injected audit failure/);
assert.equal(Number((await row('select count(*) n from platform_payments')).n),0);
assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[orgA])).current_period_end,initial.current_period_end);
await db.exec('drop trigger fail_audit_test on audit_log');
assert.ok((await charge()).id);assert.equal((await charge()).id,null);
assert.ok((await Promise.all(Array.from({length:10},()=>charge()))).every((r)=>r.id===null));
assert.equal(Number((await row('select count(*) n from platform_payments')).n),1);
const active=await row('select * from organization_subscriptions where organization_id=$1',[orgA]);
assert.deepEqual(new Date(active.current_period_end),new Date(end));
await sync('pending',new Date(Date.now()+1000).toISOString());
await sync('halted',new Date(Date.now()+2000).toISOString());
assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[orgA])).current_period_end,active.current_period_end);
await sync('active',new Date(Date.now()+3000).toISOString(),false,true);
assert.equal((await row('select auto_renew from organization_subscriptions where organization_id=$1',[orgA])).auto_renew,false);
await sync('cancelled',new Date(Date.now()+4000).toISOString());
await assert.rejects(db.query(`insert into platform_payments(organization_id,package_id,amount_minor,status) values($1,$2,59900,'created')`,[orgA,pkg]),/Stop AutoPay/);
await sync('cancelled',new Date(Date.now()+5000).toISOString(),true);
await sync('active',new Date(Date.now()+6000).toISOString());
assert.equal((await row('select recurring_status from organization_subscriptions where organization_id=$1',[orgA])).recurring_status,'cancelled');
assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[orgA])).current_period_end,active.current_period_end);
// A delayed earlier paid invoice is recorded without shortening or extending access.
await db.query(`update platform_billing_operations set start_at=start_at-interval '31 days' where id=$1`,[op.id]);
const earlier=new Date(new Date(start).getTime()-31*86400000).toISOString();
await charge('pay_delayed',earlier,start);
assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[orgA])).current_period_end,active.current_period_end);
// Receipt claim is shared by both events and can only succeed once.
const claimReceipt=()=>row(`update platform_payments set receipt_claimed_at=now() where provider_payment_id='pay_test' and receipt_claimed_at is null returning id`);
assert.ok(await claimReceipt());assert.equal(await claimReceipt(),undefined);
const manual=await row(`insert into platform_payments(organization_id,package_id,amount_minor,status) values($1,$2,59900,'created') returning id`,[orgA,pkg]);
await assert.rejects(reserve(),/pending manual/);
const manualSettle=()=>row(`select settle_platform_manual_payment($1,'pay_manual','{}') result`,[manual.id]);
assert.equal((await manualSettle()).result.outcome,'settled');assert.equal((await manualSettle()).result.outcome,'already_settled');
const newer=await reserve();assert.notEqual(newer.id,op.id);
await db.query(`select sync_platform_autopay($1,'sub_new','authenticated',$2,$3)`,[newer.id,new Date(Date.now()+7000).toISOString(),newer.start_at]);
await sync('cancelled',new Date(Date.now()+8000).toISOString(),true);
assert.equal((await row('select provider_subscription_id from organization_subscriptions where organization_id=$1',[orgA])).provider_subscription_id,'sub_new');
const newAccess=await row('select current_period_end from organization_subscriptions where organization_id=$1',[orgA]);
const lateStart=new Date(new Date(newAccess.current_period_end).getTime()+86400000).toISOString();
await charge('pay_old_late',lateStart,new Date(new Date(lateStart).getTime()+31*86400000).toISOString());
assert.deepEqual((await row('select current_period_end from organization_subscriptions where organization_id=$1',[orgA])).current_period_end,newAccess.current_period_end);
assert.equal((await row(`select after->>'event' event from audit_log where after->>'payment_id'='pay_old_late'`)).event,'autopay.late_charge_requires_review');
// Inbox states: a duplicate during processing is busy, not falsely acknowledged.
const claimEvent=()=>row(`select claim_platform_billing_event('platform:evt_test','subscription.charged','{}') result`);
const event=(await claimEvent()).result;assert.equal(event.state,'claimed');assert.equal((await claimEvent()).result.state,'busy');
await db.query('update payment_provider_events set processing_started_at=null,processing_error=$1 where id=$2',['injected',event.id]);
assert.equal((await claimEvent()).result.state,'claimed');
await db.query('update payment_provider_events set processed_at=now() where id=$1',[event.id]);
assert.equal((await claimEvent()).result.state,'done');
// Actual grants and tenant RLS: no authenticated caller can mutate via RPC.
await db.query(`select set_config('test.org_id',$1,false), set_config('test.role','owner',false)`,[orgA]);
await db.exec('set role authenticated');
assert.equal(Number((await row('select count(*) n from platform_billing_operations')).n),2);
await assert.rejects(reserve(),/permission denied/);
await db.exec('reset role');
await db.query(`select set_config('test.org_id',$1,false), set_config('test.role','owner',false)`,[orgB]);
await db.exec('set role authenticated');
assert.equal(Number((await row('select count(*) n from platform_billing_operations')).n),0);
await db.exec('reset role');
await db.query(`select set_config('test.org_id',$1,false), set_config('test.role','staff',false)`,[orgA]);
await db.exec('set role authenticated');
assert.equal(Number((await row('select count(*) n from platform_billing_operations')).n),0);
await db.exec('reset role');
await db.close();
console.log('AutoPay PostgreSQL: trial, reservation, manual barrier, rollback, dedupe, ordering, cancellation, receipts and tenant/RPC security passed.');
