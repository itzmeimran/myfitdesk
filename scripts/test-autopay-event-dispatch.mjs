import assert from 'node:assert/strict';
import { createAutoPayDb, migrationSql } from './lib/autopay-db-fixture.mjs';

const db = await createAutoPayDb();
const row = async (sql, args = []) => (await db.query(sql, args)).rows[0];
await db.exec(`
  create table plan_offers(id uuid primary key default gen_random_uuid(), package_id uuid,
    discount_minor bigint, is_enabled boolean default true, starts_at timestamptz, expires_at timestamptz);
  create or replace function plan_effective_price(p_package_id uuid)
  returns table(effective_price_minor bigint) language sql as $$
    select p.price_minor - coalesce((select max(discount_minor) from plan_offers o
      where o.package_id=p.id and is_enabled and (starts_at is null or starts_at<=now())
        and (expires_at is null or expires_at>now())),0)
    from platform_packages p where p.id=p_package_id $$;
  create schema cron;
  create table cron.job(jobid bigserial primary key, jobname text unique, schedule text,
    command text, username text default current_user, active boolean default true);
  create function cron.schedule(text,text,text) returns bigint language plpgsql as $$
    declare id bigint; begin
      insert into cron.job(jobname,schedule,command) values($1,$2,$3)
      on conflict(jobname) do update set schedule=excluded.schedule, command=excluded.command
      returning jobid into id; return id;
    end $$;
  create function cron.alter_job(job_id bigint, schedule text default null,
    command text default null, database text default null, username text default null, active boolean default null)
  returns void language plpgsql as $$ begin
    update cron.job j set schedule=coalesce($2,j.schedule),command=coalesce($3,j.command),
      username=coalesce($5,j.username),active=coalesce($6,j.active) where j.jobid=$1;
  end $$;
  create schema vault;
  create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
  insert into vault.decrypted_secrets values ('myfitdesk_base_url','https://dev.myfitdesk.app'),
    ('cron_secret','test-cron'),('vercel_protection_bypass','test-bypass');
  create schema net;
  create table net._http_response(id bigint,status_code integer,content text,timed_out boolean default false,error_msg text);
  create table net.requests(id bigserial primary key,url text,headers jsonb);
  create function net.http_get(url text,params jsonb default '{}'::jsonb,headers jsonb default '{}'::jsonb,
    timeout_milliseconds integer default 2000) returns bigint language plpgsql as $$
    declare id bigint; begin
      if current_setting('test.enqueue_failure',true)='true' then raise exception 'transport unavailable'; end if;
      insert into net.requests(url,headers) values($1,$3) returning requests.id into id; return id;
    end $$;
`);
await db.exec(migrationSql('0096_platform_autopay_price_changes.sql'));
await db.exec(migrationSql('0098_platform_autopay_service_schema_permissions.sql'));
const originalJob = await row('select jobid from cron.job');
await db.exec(migrationSql('0101_platform_autopay_event_dispatch.sql'));
const journal = () => row('select * from app.platform_autopay_dispatch');
const job = () => row('select * from cron.job');
const dispatch = (event = false) => row('select app.dispatch_platform_autopay_prices($1) request', [event]);
const count = async () => Number((await row('select count(*) n from net.requests')).n);
const respond = async (status, content = null) => {
  const state = await journal();
  assert.ok(state.request_id, 'there must be a pending request');
  await db.query('insert into net._http_response(id,status_code,content) values($1,$2,$3)', [state.request_id,status,content]);
};
const advanceRetry = () => db.exec("update app.platform_autopay_dispatch set retry_not_before=now()-interval '1 second'");
const makeMandate = async code => {
  const gym = (await row('insert into organizations default values returning id')).id;
  const pkg = (await row(`insert into platform_packages(code,name,price_minor,billing_period,duration_days,
    razorpay_plan_test_id,recurring_period,recurring_interval,recurring_total_count)
    values($1,'Pro',59900,'monthly',30,'plan_test','monthly',1,120) returning id`, [code])).id;
  const op = await row("select (reserve_platform_autopay($1,$2,'test',null)).*", [gym,pkg]);
  await db.query("select sync_platform_autopay($1,$2,'authenticated',now(),$3)", [op.id,'sub_'+code,op.start_at]);
  return { gym,pkg,op };
};
const finish = async ids => {
  await db.query(`update platform_billing_operations set state='terminal',price_change_status='authorization_required',
    price_change_notice_claimed_at=now(),price_change_started_at=null where id=any($1::uuid[])`, [ids]);
};

assert.equal((await job()).jobid, originalJob.jobid, 'retain existing cron identity');
assert.equal((await job()).active, false, 'no recurring idle job');
assert.equal(await count(), 0);
const first = await makeMandate('first');
assert.equal((await job()).active, false, 'unchanged mandate needs no wake');
await db.query('update platform_packages set price_minor=price_minor where id=$1', [first.pkg]);
assert.equal(await count(),0,'no-op price write does not enqueue');
await db.query('update platform_packages set price_minor=69900 where id=$1', [first.pkg]);
assert.equal(await count(), 1, 'price edit immediately enqueues worker');
const request = await row('select * from net.requests');
assert.equal(request.url,'https://dev.myfitdesk.app/api/cron/billing-autopay');
assert.equal(request.headers.Authorization,'Bearer test-cron');
assert.equal(request.headers['x-vercel-protection-bypass'],'test-bypass');
assert.equal((await job()).active,true);
assert.notEqual((await job()).schedule,'* * * * *', 'timer targets a specific minute');
await db.query('update platform_packages set price_minor=79900 where id=$1', [first.pkg]);
assert.equal(await count(),1,'coalesce edits during an in-flight request');
await finish([first.op.id]); await respond(200); await dispatch();
assert.equal((await job()).active,false,'successful drain disables timer');

// A rolled-back edit must roll back the HTTP enqueue and timer changes too.
const rollback = await makeMandate('rollback');
const beforeRollback = await count();
await db.exec('begin');
await db.query('update platform_packages set price_minor=69900 where id=$1',[rollback.pkg]);
await db.exec('rollback');
assert.equal(await count(),beforeRollback);
assert.equal((await job()).active,false);

// Authenticated catalogue editors can cause the fixed trigger, but cannot call
// the Vault/cron helper, read its private journal, or redirect a worker request.
await db.exec(`grant update on platform_packages to authenticated;
  create policy test_admin_price_update on platform_packages for update to authenticated using(true) with check(true);
  set role authenticated;`);
await db.query('update platform_packages set price_minor=69900 where id=$1',[rollback.pkg]);
await assert.rejects(dispatch(true), /permission denied/);
await assert.rejects(journal(), /permission denied/);
await db.exec('reset role');
assert.equal(await count(),beforeRollback+1);

// Failed requests retry with exponential backoff instead of repeating every
// minute. The marked operation remains durable throughout the failure.
await respond(503); await dispatch();
assert.equal((await journal()).failures,1);
assert.equal(await count(),beforeRollback+1);
await advanceRetry(); await dispatch();
assert.equal(await count(),beforeRollback+2);
await respond(200,'unexpected non-JSON response'); await dispatch();
assert.equal((await journal()).failures,2);
assert.ok(new Date((await journal()).retry_not_before).getTime()-Date.now()>110000);
// A fresh price edit expedites an outstanding retry.
await db.query('update platform_packages set price_minor=79900 where id=$1',[rollback.pkg]);
assert.equal(await count(),beforeRollback+3);
// Lost pg_net response/queue cannot strand the durable operation forever.
await db.exec("update app.platform_autopay_dispatch set requested_at=now()-interval '6 minutes'");
await dispatch(); assert.equal((await journal()).failures,3);
await advanceRetry(); await dispatch();
await finish([rollback.op.id]); await respond(200); await dispatch();
assert.equal((await job()).active,false);

// Future offers arm a timer without an HTTP call; deleting the offer cancels
// that timer. The calendar expression uses the configured cron timezone.
const timed = await makeMandate('timed');
const plan = (await row("insert into plans values(gen_random_uuid(),'active',true) returning id")).id;
await db.query('update platform_packages set plan_id=$1 where id=$2',[plan,timed.pkg]);
const beforeOffer = await count();
const offer = await row(`insert into plan_offers(package_id,discount_minor,starts_at,expires_at)
  values($1,10000,now()+interval '1 day',now()+interval '2 days') returning *`,[timed.pkg]);
assert.equal(await count(),beforeOffer);
assert.equal((await job()).active,true);
assert.ok(new Date((await journal()).wake_at).getTime()>Date.now()+23*3600000);
await db.query('delete from plan_offers where id=$1',[offer.id]);
assert.equal((await job()).active,false);
await db.query(`insert into plan_offers(id,package_id,discount_minor,starts_at,expires_at)
  values($1,$2,10000,now()+interval '1 day',now()+interval '2 days')`,[offer.id,timed.pkg]);
// Simulate clock crossing the scheduled start without firing an edit trigger.
await db.exec('alter table plan_offers disable trigger all');
await db.query("update plan_offers set starts_at=now()-interval '1 second' where id=$1",[offer.id]);
await db.exec('alter table plan_offers enable trigger all');
await dispatch(); assert.equal(await count(),beforeOffer+1,'offer boundary wakes worker');
await finish([timed.op.id]); await respond(200); await dispatch();
assert.equal((await job()).active,false);

// An offer already active when a mandate is reserved must arm its expiry.
const expiryGym = (await row('insert into organizations default values returning id')).id;
const expiryPkg = (await row(`insert into platform_packages(code,name,plan_id,price_minor,billing_period,duration_days,
  razorpay_plan_test_id,recurring_period,recurring_interval,recurring_total_count)
  values('expiry','Pro',$1,59900,'monthly',30,'plan_offer','monthly',1,120) returning id`,[plan])).id;
const expiryOffer = await row(`insert into plan_offers(package_id,discount_minor,expires_at)
  values($1,10000,now()+interval '1 day') returning id`,[expiryPkg]);
const expiryOp = await row("select (reserve_platform_autopay($1,$2,'test',null)).*",[expiryGym,expiryPkg]);
assert.equal(expiryOp.amount_minor,49900);
assert.equal((await job()).active,true,'reservation arms an existing offer expiry');
const beforeExpiry = await count();
await db.exec('alter table plan_offers disable trigger all');
await db.query("update plan_offers set expires_at=now()-interval '1 second' where id=$1",[expiryOffer.id]);
await db.exec('alter table plan_offers enable trigger all');
await dispatch(); assert.equal(await count(),beforeExpiry+1,'expiry wakes without a row event');
await finish([expiryOp.id]); await respond(200); await dispatch();
assert.equal((await job()).active,false);

// Existing claim batches are bounded to four owners; successful partial work
// must immediately enqueue the remaining owners rather than going idle.
const batch = [];
for (let i=0;i<5;i++) batch.push(await makeMandate('batch'+i));
const beforeBatch = await count();
await db.query('update platform_packages set price_minor=69900 where id=any($1::uuid[])',[batch.map(x=>x.pkg)]);
assert.equal(await count(),beforeBatch+1);
const claimed = (await db.query("select * from claim_platform_autopay_price_changes('test',4)")).rows;
assert.equal(claimed.length,4);
await finish(claimed.map(x=>x.id)); await respond(200); await dispatch();
assert.equal(await count(),beforeBatch+2,'remaining batch wakes immediately');
await finish(batch.map(x=>x.op.id)); await respond(200); await dispatch();
assert.equal((await job()).active,false);

// A failed enqueue keeps the edit and a retry wake instead of losing work.
const transport = await makeMandate('transport');
await db.exec("select set_config('test.enqueue_failure','true',false)");
await db.query('update platform_packages set price_minor=69900 where id=$1',[transport.pkg]);
assert.match((await journal()).last_error,/HTTP enqueue failed/);
assert.equal((await job()).active,true);
await db.exec("select set_config('test.enqueue_failure','false',false)");
await advanceRetry(); await dispatch();
await finish([transport.op.id]); await respond(200); await dispatch();
assert.equal((await job()).active,false);

// Incomplete dev Vault settings must not send secrets to a different host or
// silently discard an edit. Restore config and process the durable operation.
const config = await makeMandate('config');
await db.exec("delete from vault.decrypted_secrets where name='vercel_protection_bypass'");
const beforeMissingConfig = await count();
await db.query('update platform_packages set price_minor=69900 where id=$1',[config.pkg]);
assert.equal(await count(),beforeMissingConfig);
assert.match((await journal()).last_error,/configuration is incomplete/);
await db.exec("insert into vault.decrypted_secrets values('vercel_protection_bypass','test-bypass')");
await advanceRetry(); await dispatch();
await finish([config.op.id]); await respond(200); await dispatch();
assert.equal((await job()).active,false);
await db.exec('set role service_role');
await assert.rejects(dispatch(),/permission denied/);
await db.exec('reset role');
const disabled = await makeMandate('disabled');
await db.query('update platform_packages set price_minor=69900 where id=$1',[disabled.pkg]);
await respond(200,JSON.stringify({skipped:'autopay_disabled'})); await dispatch();
assert.equal((await job()).active,false,'disabled deployment stops all retries');
assert.equal((await row('select price_change_status from platform_billing_operations where id=$1',[disabled.op.id])).price_change_status,
  'pending_cancel','disabled rollout retains durable work for later activation');
await db.close();
console.log('AutoPay event dispatch: idle shutdown, immediate/coalesced edits, rollback, role isolation, backoff, lost-request recovery, timed offers and configuration recovery passed.');
