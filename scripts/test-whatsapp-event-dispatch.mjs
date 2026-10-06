// Real SQL execution; pg_cron/pg_net/Vault are transport fixtures, no external sends.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
process.on('uncaughtException', error => {
  console.error(error.message);
  if (error.where) console.error(error.where);
  process.exitCode = 1;
});

const db = new PGlite();
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const row = async (sql, args = []) => (await rows(sql, args))[0];
const exec = sql => db.exec(sql);
await exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema app; create schema cron; create schema net; create schema vault; create schema auth;
  create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  create function app.is_owner(uuid) returns boolean language sql as $$ select false $$;
  create function app.is_service_role() returns boolean language sql as $$
    select current_setting('request.jwt.claim.role',true) = 'service_role' $$;
  select set_config('request.jwt.claim.role','service_role',false);
  create table organizations(id uuid primary key default gen_random_uuid(), default_timezone text default 'Asia/Kolkata');
  create table owner_whatsapp_automation_settings(organization_id uuid primary key references organizations(id),
    daily_brief_time time default '06:00', daily_brief_enabled boolean default true,
    inactivity_alerts_enabled boolean default true, low_credit_alerts_enabled boolean default true);
  create table whatsapp_credit_balances(organization_id uuid primary key references organizations(id),
    balance integer, purchased_total bigint default 100, used_total bigint default 0);
  create table bulk_communication_runs(id uuid primary key default gen_random_uuid(), organization_id uuid,
    branch_id uuid, group_id uuid, channel text default 'whatsapp', status text, scheduled_at timestamptz,
    claimed_at timestamptz, created_at timestamptz default now(), total_recipients integer,
    skipped_no_phone_count integer, credits_required integer, completed_at timestamptz, error_message text,
    cancelled_at timestamptz, cancelled_by uuid);
  create unique index one_running_campaign on bulk_communication_runs(organization_id,branch_id,group_id)
    where status='running';
  create table bulk_communication_recipients(id uuid primary key default gen_random_uuid(), run_id uuid,
    organization_id uuid, member_id uuid, member_name text, phone_e164 text, status text default 'pending',
    error_message text, attempted_at timestamptz,
    unique(run_id,member_id));
  create table whatsapp_messages(id uuid primary key default gen_random_uuid(), organization_id uuid,
    direction text default 'outbound', status text, scheduled_for timestamptz, next_attempt_at timestamptz,
    locked_at timestamptz, bulk_run_id uuid, bulk_recipient_id uuid, member_id uuid, phone_number_e164 text not null,
    template_name text, template_key text, message_type text, category text check(category in ('utility','marketing','authentication')),
    origin text, max_attempts integer, payload jsonb, created_at timestamptz default now(), credits_used integer,
    failed_at timestamptz, error_message text);
  create function refresh_bulk_communication_run(p_run_id uuid) returns void language plpgsql set search_path = public as $$ begin
    update bulk_communication_runs set status = case when exists(
      select 1 from bulk_communication_recipients where run_id=p_run_id and status='pending'
    ) then 'running' else 'completed' end where id=p_run_id; end $$;
  create table cron.job(jobid bigserial primary key,jobname text unique,schedule text,command text,
    username text default current_user,active boolean default true);
  create function cron.schedule(text,text,text) returns bigint language plpgsql as $$
    declare job bigint; begin
      insert into cron.job(jobname,schedule,command) values($1,$2,$3)
      on conflict(jobname) do update set schedule=excluded.schedule, command=excluded.command
      returning jobid into job; return job; end $$;
  create function cron.alter_job(job_id bigint,schedule text default null,command text default null,
    database text default null,username text default null,active boolean default null)
  returns void language plpgsql as $$ begin
    update cron.job j set schedule=coalesce($2,j.schedule),command=coalesce($3,j.command),
      username=coalesce($5,j.username),active=coalesce($6,j.active) where j.jobid=$1; end $$;
  create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
  insert into vault.decrypted_secrets values ('myfitdesk_base_url','https://dev.myfitdesk.app'),
    ('cron_secret','fixture-secret'),('vercel_protection_bypass','fixture-bypass');
  create table net._http_response(id bigint,status_code integer,content text,timed_out boolean default false,error_msg text);
  create table net.requests(id bigserial primary key,url text,headers jsonb,timeout_ms integer);
  create function net.http_get(url text,params jsonb default '{}'::jsonb,headers jsonb default '{}'::jsonb,
    timeout_milliseconds integer default 2000) returns bigint language plpgsql as $$
    declare request bigint; begin
      if current_setting('test.enqueue_failure',true)='true' then raise exception 'transport unavailable'; end if;
      insert into net.requests(url,headers,timeout_ms) values($1,$3,$4) returning id into request;
      return request; end $$;
`);
await exec(readFileSync(new URL('../supabase/migrations/0108_whatsapp_event_dispatch.sql', import.meta.url), 'utf8'));
const state = lane => row('select * from app.whatsapp_dispatch where lane=$1',[lane]);
const dispatch = lane => row('select app.dispatch_whatsapp_work($1)',[lane]);
const count = async () => Number((await row('select count(*) n from net.requests')).n);
const respond = async (lane, status = 200) => {
  const s = await state(lane);
  if (s.request_id) await db.query('insert into net._http_response(id,status_code) values($1,$2)',[s.request_id,status]);
};
const reset = async () => {
  await exec('truncate whatsapp_messages,bulk_communication_recipients,bulk_communication_runs,owner_whatsapp_automation_settings,whatsapp_credit_balances,organizations,app.whatsapp_owner_due cascade');
  await exec('update app.whatsapp_dispatch set request_id=null, requested_at=null, retry_not_before=null, failures=0');
  await exec('select app.recover_whatsapp_dispatch()');
};

assert.equal(await count(),0,'idle migration creates no HTTP calls');
assert.equal((await row("select count(*) n from cron.job where active and jobname <> 'recover-whatsapp-dispatch'")).n,0);
await exec("insert into whatsapp_messages(phone_number_e164,status) values('+919999999999','queued')");
assert.equal(await count(),1,'insert wakes immediately');
await exec("insert into whatsapp_messages(phone_number_e164,status) select '+919999999999','queued' from generate_series(1,100)");
assert.equal(await count(),1,'bulk and repeated inserts coalesce behind pending HTTP');
assert.equal((await row('select timeout_ms from net.requests limit 1')).timeout_ms,310000);
await respond('queue');
await exec("update whatsapp_messages set status='sent'");
assert.equal((await state('queue')).wake_at,null,'drained queue deactivates');
assert.equal(await count(),1);
await reset();
const beforeFuture = await count();
await exec("insert into whatsapp_messages(phone_number_e164,status,scheduled_for) values('+919999999999','queued',now()+interval '1 day')");
assert.equal(await count(),beforeFuture,'future message arms timer without HTTP');
assert.ok((await state('queue')).wake_at);
await exec("update whatsapp_messages set next_attempt_at=now()+interval '2 days'");
assert.ok(new Date((await state('queue')).wake_at).getTime() > Date.now()+36*3600000,'retry and scheduled_for both constrain due time');
await exec("update whatsapp_messages set status='skipped'");
assert.equal((await state('queue')).wake_at,null,'cancellation deactivates timer');
await exec("insert into whatsapp_messages(phone_number_e164,status,locked_at) values('+919999999999','processing',now())");
assert.equal(await count(),beforeFuture,'inline receipt arms only stale-lease timer');
await exec("update whatsapp_messages set locked_at=now()-interval '16 minutes'");
assert.equal(await count(),beforeFuture+1,'expired processing lease wakes recovery');
await reset();
await db.query("select app.schedule_whatsapp_wake('queue',$1)",['2030-12-03T12:30:00Z']);
assert.equal((await state('queue')).wake_at.toISOString(),'2030-12-03T12:30:00.000Z','exact scheduled minute is not delayed a minute');
await reset();
await exec("insert into whatsapp_messages(phone_number_e164,status) values('+919999999999','queued')");
await respond('queue',500);
const beforeFailure = await count();
await dispatch('queue');
assert.equal(await count(),beforeFailure);
await exec("insert into whatsapp_messages(phone_number_e164,status) values('+919999999999','queued')");
assert.equal(await count(),beforeFailure,'new inserts cannot bypass transport backoff');
await exec("update app.whatsapp_dispatch set retry_not_before=now()-interval '1 second' where lane='queue'");
await dispatch('queue');
assert.equal(await count(),beforeFailure+1);
await exec("update app.whatsapp_dispatch set requested_at=now()-interval '7 minutes' where lane='queue'");
await dispatch('queue');
assert.equal(await count(),beforeFailure+1,'lost response backs off, never an immediate resend storm');
await reset();
await exec("select set_config('test.enqueue_failure','true',false)");
await exec("insert into whatsapp_messages(phone_number_e164,status) values('+919999999999','queued')");
assert.equal((await row('select count(*) n from whatsapp_messages')).n,1,'transport outage does not roll back business data');
assert.match((await state('queue')).last_error,/HTTP enqueue failed/);
await exec("select set_config('test.enqueue_failure','false',false)");
await reset();
await exec("delete from vault.decrypted_secrets where name='vercel_protection_bypass'");
const beforeMissing = await count();
await exec("insert into whatsapp_messages(phone_number_e164,status) values('+919999999999','queued')");
assert.equal(await count(),beforeMissing,'dev protection missing: no unauthenticated HTTP storm');
await reset();
await exec("insert into vault.decrypted_secrets values('vercel_protection_bypass','fixture-bypass'); update vault.decrypted_secrets set decrypted_secret='https://myfitdesk.app' where name='myfitdesk_base_url'");
await exec("insert into whatsapp_messages(phone_number_e164,status) values('+919999999999','queued')");
assert.equal((await row('select url from net.requests order by id desc limit 1')).url,'https://www.myfitdesk.app/api/cron/whatsapp-queue');
await reset();

const org = (await row('insert into organizations default values returning id')).id;
await db.query('insert into owner_whatsapp_automation_settings(organization_id) values($1)',[org]);
await db.query("update app.whatsapp_owner_due set daily_at=now()-interval '1 minute' where organization_id=$1",[org]);
const claims = await rows('select * from claim_due_owner_whatsapp_organizations()');
assert.equal(claims.length,1);
assert.equal(claims[0].daily_due,true);
assert.equal((await rows('select * from claim_due_owner_whatsapp_organizations()')).length,0,'second worker cannot claim same org');
await db.query('select finish_owner_whatsapp_organizations($1,true)',[JSON.stringify([{organization_id:org,claim_token:'00000000-0000-0000-0000-000000000001'}])]);
assert.equal((await rows('select * from claim_due_owner_whatsapp_organizations()')).length,0,'wrong token cannot complete another worker claim');
await db.query('select finish_owner_whatsapp_organizations($1,true)',[JSON.stringify(claims)]);
assert.equal((await rows('select * from claim_due_owner_whatsapp_organizations()')).length,0,'successful daily pass advances only this org');
await db.query('insert into whatsapp_credit_balances(organization_id,balance) values($1,100)',[org]);
await db.query('update whatsapp_credit_balances set balance=49 where organization_id=$1',[org]);
const creditClaims = await rows('select * from claim_due_owner_whatsapp_organizations()');
assert.equal(creditClaims[0].daily_due,false,'threshold crossing claims only low-credit discovery');
await db.query('update whatsapp_credit_balances set balance=19 where organization_id=$1',[org]);
await db.query('select finish_owner_whatsapp_organizations($1,true)',[JSON.stringify(creditClaims)]);
const newerClaims = await rows('select * from claim_due_owner_whatsapp_organizations()');
assert.equal(newerClaims.length,1,'event arriving during discovery survives completion');
await db.query('select finish_owner_whatsapp_organizations($1,false)',[JSON.stringify(newerClaims)]);
assert.equal((await rows('select * from claim_due_owner_whatsapp_organizations()')).length,0,'failed owner pass has five-minute lease/backoff');
await exec("update app.whatsapp_owner_due set claimed_at=now()-interval '6 minutes'");
assert.equal((await rows('select * from claim_due_owner_whatsapp_organizations()')).length,1,'expired owner lease recovers');
await db.query("update owner_whatsapp_automation_settings set daily_brief_time='18:00' where organization_id=$1",[org]);
assert.equal(Number((await row('select extract(hour from app.whatsapp_owner_daily_at($1,true) at time zone \'Asia/Kolkata\') h',[org])).h),18);
await reset();

const orgA = (await row('insert into organizations default values returning id')).id;
const orgB = (await row('insert into organizations default values returning id')).id;
const branch = crypto.randomUUID(), group = crypto.randomUUID(), member = crypto.randomUUID(), recipient = crypto.randomUUID();
const campaign = (await row("insert into bulk_communication_runs(organization_id,branch_id,group_id,status,scheduled_at) values($1,$2,$3,'scheduled',now()+interval '1 day') returning id",[orgA,branch,group])).id;
const beforeCampaign = await count();
assert.equal((await rows('select * from claim_due_broadcast_campaigns()')).length,0);
await db.query('update bulk_communication_runs set scheduled_at=now() where id=$1',[campaign]);
assert.equal(await count(),beforeCampaign+1);
assert.equal((await rows('select * from claim_due_broadcast_campaigns()')).length,1);
assert.equal((await rows('select * from claim_due_broadcast_campaigns()')).length,0);
const recipients = [{id:recipient,run_id:campaign,organization_id:orgA,member_id:member,member_name:'Test',phone_e164:'+919999999999'}];
const messages = [{organization_id:orgA,member_id:member,phone_number_e164:'+919999999999',template_name:'test',category:'utility',bulk_run_id:campaign,bulk_recipient_id:recipient,payload:{}}];
const publish = (r=recipients,m=messages) => row('select queue_claimed_whatsapp_campaign($1,$2,$3,0,5) outcome',[campaign,JSON.stringify(r),JSON.stringify(m)]);
await assert.rejects(publish([{...recipients[0],organization_id:orgB}]),/tenant mismatch/);
await assert.rejects(publish(recipients,[{...messages[0],category:'invalid'}]),/check constraint/);
assert.equal((await row('select status from bulk_communication_runs where id=$1',[campaign])).status,'queuing','invalid message rolls back parent/recipients');
assert.equal((await row('select count(*) n from bulk_communication_recipients')).n,0);
assert.equal((await publish()).outcome,'queued');
assert.equal((await publish()).outcome,'unavailable','second expansion never creates duplicate recipients/messages');
assert.equal((await row('select count(*) n from whatsapp_messages')).n,1);
assert.equal((await row('select count(*) n from bulk_communication_recipients')).n,1);

// Legacy crash after recipient insert but before message insert is rebuildable.
const stranded = (await row("insert into bulk_communication_runs(organization_id,branch_id,group_id,status,claimed_at) values($1,$2,$3,'queuing',now()-interval '16 minutes') returning id",[orgB,branch,group])).id;
await db.query('insert into bulk_communication_recipients(run_id,organization_id,member_id) values($1,$2,$3)',[stranded,orgB,member]);
const recovered = await rows('select * from claim_due_broadcast_campaigns()');
assert.equal(recovered[0].id,stranded);
assert.equal((await row('select count(*) n from bulk_communication_recipients where run_id=$1',[stranded])).n,0);
await db.query("update bulk_communication_runs set status='queuing',claimed_at=now()-interval '16 minutes' where id=$1",[campaign]);
assert.equal((await rows('select * from claim_due_broadcast_campaigns()')).length,0,'existing messages prevent expansion recovery from resending audience');
assert.equal((await row('select count(*) n from whatsapp_messages')).n,1);

// Preparation retries back off and stop, while an audience conflict is a wait.
const retryRun = (await row("insert into bulk_communication_runs(organization_id,status,claimed_at) values($1,'queuing',now()) returning id",[orgB])).id;
await db.query("select release_broadcast_campaign_claim($1,now()+interval '5 minutes')",[retryRun]);
assert.equal((await row('select expansion_failures from bulk_communication_runs where id=$1',[retryRun])).expansion_failures,0);
for (let i=0;i<8;i++) {
  await db.query("update bulk_communication_runs set status='queuing' where id=$1",[retryRun]);
  await db.query('select release_broadcast_campaign_claim($1)',[retryRun]);
}
const stopped = await row('select status,expansion_failures,completed_at from bulk_communication_runs where id=$1',[retryRun]);
assert.equal(stopped.status,'failed');
assert.equal(stopped.expansion_failures,8);
assert.ok(stopped.completed_at);
await db.query('select cancel_broadcast_campaign($1)',[stranded]);
assert.equal((await row('select status from bulk_communication_runs where id=$1',[stranded])).status,'cancelled');
await db.query('select cancel_broadcast_campaign($1)',[campaign]);
assert.equal((await row('select status from whatsapp_messages where bulk_run_id=$1',[campaign])).status,'skipped','cancelling a published campaign removes waiting sends');
assert.equal((await publish()).outcome,'unavailable','cancelled campaigns cannot be published again');

await import('./test-server-hooks.mjs');
const { aggregateMessageRows } = await import('../src/features/whatsapp/overview-logic.ts');
await reset();
await db.query(`insert into organizations(id) values($1),($2)`,[orgA,orgB]);
await db.query(`insert into whatsapp_messages(organization_id,phone_number_e164,status,credits_used,origin,created_at)
  select $1,'+919999999999','sent',5,'bulk','2026-10-02'::timestamptz from generate_series(1,31000)`,[orgA]);
await db.query(`insert into whatsapp_messages(organization_id,phone_number_e164,status,credits_used,origin,created_at) values
  ($1,'+919999999999','read',5,'single','2026-10-03'),
  ($1,'+919999999999','delivered',5,null,'2026-10-03'),
  ($1,'+919999999999','failed',5,'bulk','2026-10-01'),
  ($1,'+919999999999','failed',5,'bulk','2026-09-30'),
  ($1,'+919999999999','failed',5,'bulk','2026-09-01'),
  ($1,'+919999999999','skipped',null,'bulk','2026-10-04'),
  ($1,'+919999999999','processing',-1,'single','2026-10-04'),
  ($2,'+919999999999','sent',100,'single','2026-10-04')`,[orgA,orgB]);
const statsRows = (await rows('select status,credits_used,origin,created_at from whatsapp_messages where organization_id=$1',[orgA]))
  .map(r=>({...r,created_at:r.created_at.toISOString()}));
const expectedStats = aggregateMessageRows(statsRows,{monthStartMs:Date.parse('2026-10-01'),failureWindowStartMs:Date.parse('2026-09-29')});
const stats = async orgId => (await row("select whatsapp_monthly_statistics($1,'2026-10-01','2026-09-29') stats",[orgId])).stats;
const actualStats = await stats(orgA);
actualStats.lastFailedAt = new Date(actualStats.lastFailedAt).toISOString();
assert.deepEqual(actualStats,expectedStats,'SQL matches application totals including >30K rows, month boundary, origins and recent failures');
await exec(`alter table whatsapp_messages enable row level security;
  create policy fixture_org_read on whatsapp_messages for select to authenticated
    using(organization_id = nullif(current_setting('test.org_id',true),'')::uuid);
  grant select on whatsapp_messages to authenticated;`);
await db.query("select set_config('test.org_id',$1,false)",[orgA]);
// Public callers cannot dispatch, inspect journals, claim or publish across tenants.
await exec("select set_config('request.jwt.claim.role','authenticated',false); set role authenticated");
await assert.rejects(rows('select * from claim_due_owner_whatsapp_organizations()'),/permission denied/);
await assert.rejects(rows('select * from claim_due_broadcast_campaigns()'),/permission denied/);
await assert.rejects(rows('select * from app.whatsapp_dispatch'),/permission denied/);
await assert.rejects(publish(),/permission denied/);
assert.equal((await stats(orgA)).sent,31000,'aggregate reads under authenticated RLS');
assert.equal((await stats(orgB)).sent,0,'aggregate cannot reveal another tenant');
assert.equal((await row('select whatsapp_queue_health($1) health',[orgA])).health.backlog,1);
assert.equal((await row('select whatsapp_queue_health($1) health',[orgB])).health.backlog,0,'queue health observes the same RLS');
await exec('reset role');
const verification = (await db.query(readFileSync(new URL('../supabase/apply/0108_verify.sql',import.meta.url),'utf8'))).rows[0].verification;
assert.equal(verification.scheduled_jobs.length,4,'all scheduled jobs appear in one verification result');
assert.equal(verification.dispatch_state.length,3,'all dispatch lanes appear in one verification result');
assert.equal(verification.triggers.length,6);
assert.equal(verification.private_table_security.length,2);
assert(verification.private_table_security.every(table=>table.relrowsecurity));
assert.equal(verification.permissions.length,7);
assert.equal(new Set(verification.indexes.map(index=>index.indexname)).size,verification.indexes.length,'indexes are listed once');
await exec(readFileSync(new URL('../supabase/apply/0108_rollback_dispatch.sql',import.meta.url),'utf8'));
assert.equal((await row("select count(*) n from cron.job where active and schedule='* * * * *'")).n,3);
await exec(readFileSync(new URL('../supabase/apply/0108_resume_dispatch.sql',import.meta.url),'utf8'));
assert.ok((await row("select command from cron.job where jobname='drain-whatsapp-queue'")).command.includes('app.dispatch_whatsapp_work'));
await db.close();
console.log('WhatsApp dispatch SQL passed: idle shutdown, events, future timers, coalescing, backoff, leases, owner generations, atomic campaigns, recovery, aggregate parity and tenant permissions.');
