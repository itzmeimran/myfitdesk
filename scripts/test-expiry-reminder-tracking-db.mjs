import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [org,otherOrg,branch,otherBranch,member,owner,staff,staff2,trainer,sub,renewal] = Array.from({length:11},(_,i)=>id(i+1));
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create schema app;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create table public.organizations(id uuid primary key);
create table public.branches(id uuid primary key,organization_id uuid references public.organizations,timezone text,unique(id,organization_id));
create table public.staff_memberships(organization_id uuid,user_id uuid,branch_id uuid,role text,access_status text,first_name text,last_name text);
create table public.members(id uuid primary key,organization_id uuid,branch_id uuid,first_name text,last_name text,phone_e164 text,avatar_path text,avatar_url text,status text default 'active',deleted_at timestamptz,unique(id,organization_id));
create table public.member_subscriptions(id uuid primary key,organization_id uuid,branch_id uuid,member_id uuid,plan_name_snapshot text default 'Monthly',start_date date,end_date date,status text default 'active',deleted_at timestamptz,group_id uuid,unique(id,organization_id));
create table public.whatsapp_messages(id uuid primary key default gen_random_uuid(),organization_id uuid,member_id uuid,subscription_id uuid,reminder_due_date date,reminder_offset_days integer,origin text,status text,created_at timestamptz default now(),sent_at timestamptz,delivered_at timestamptz,read_at timestamptz);
create function app.is_owner(uuid) returns boolean language sql stable security definer as $$select exists(select 1 from public.staff_memberships where user_id=auth.uid() and organization_id=$1 and role='owner' and access_status='active')$$;
create function app.current_user_org_ids() returns uuid[] language sql stable security definer as $$select coalesce(array_agg(organization_id),'{}'::uuid[]) from public.staff_memberships where user_id=auth.uid() and access_status='active'$$;
grant usage on schema public,app,auth to authenticated;
grant select on public.members,public.member_subscriptions,public.branches to authenticated;
insert into public.organizations values('${org}'),('${otherOrg}');
insert into public.branches values('${branch}','${org}','Asia/Kolkata'),('${otherBranch}','${otherOrg}','America/Los_Angeles');
insert into auth.users values('${owner}'),('${staff}'),('${staff2}'),('${trainer}');
insert into public.staff_memberships values
('${org}','${owner}',null,'owner','active','Owner','A'),('${org}','${staff}','${branch}','staff','active','Staff','B'),
('${org}','${staff2}','${branch}','staff','active','Staff','C'),('${org}','${trainer}','${branch}','trainer','active','Trainer','D');
insert into public.members(id,organization_id,branch_id,first_name,phone_e164) values('${member}','${org}','${branch}','Alex','+910001');
insert into public.member_subscriptions(id,organization_id,branch_id,member_id,start_date,end_date)
values('${sub}','${org}','${branch}','${member}',(now() at time zone 'Asia/Kolkata')::date-20,(now() at time zone 'Asia/Kolkata')::date+3);
set test.actor='${owner}';
`);
await db.exec(readFileSync(new URL('../supabase/migrations/0117_daily_expiry_reminder_tracking.sql',import.meta.url),'utf8'));
const query = async(sql,params=[]) => (await db.query(sql,params)).rows;
const dashboard = async(tab='today',filter='all',page=0) => (await query('select public.list_expiry_reminders($1,$2,$3,\'\',$4,$5) result',[org,branch,tab,filter,page]))[0].result;
const act = async(r,action='confirm',note='') => (await query('select public.act_on_expiry_reminder($1,$2,$3,$4) result',[r.id,action,r.version,note]))[0].result;
await db.exec('set role authenticated');
let data=await dashboard();
assert.equal(data.counts.today,1); assert.equal(data.rows[0].days_remaining,3);
assert.deepEqual(data.offsets,[3,1,0]);
let r=data.rows[0];
await act(r,'opened'); assert.equal((await dashboard()).counts.pendingToday,1);
await act(r); data=await dashboard(); assert.equal(data.counts.sentToday,1); assert.equal(data.counts.pendingToday,0);
assert.equal(data.rows[0].sent_by,owner); assert.equal(data.rows[0].sent_by_name,'Owner A');
await db.exec(`set test.actor='${staff}'`);
await act(r); // A racing/stale second completion returns the existing completion.
assert.equal((await query("select count(*)::int n from public.expiry_reminder_events where event_type='manual_sent'"))[0].n,1);
await assert.rejects(act(data.rows[0],'correct','Wrong person'),/sender or owner/);
await db.exec(`set test.actor='${owner}'`);
await act(data.rows[0],'correct','Marked the wrong member');
assert.equal((await dashboard()).counts.pendingToday,1);
console.log('ok: 3-day stage, explicit confirmation only, racing duplicate, sender audit, permissioned correction');

// Move the original stage back two days while the next stage is due today.
await db.exec(`reset role; update public.expiry_reminders set scheduled_date=scheduled_date-2,expiry_date=expiry_date-2 where subscription_id='${sub}';
update public.member_subscriptions set end_date=end_date-2 where id='${sub}'; set role authenticated;`);
data=await dashboard(); assert.equal(data.counts.today,1); assert.equal(data.rows[0].offset_days,1);
assert.equal(data.counts.missed,1); assert.equal(data.counts.pendingToday,1);
let missed=(await dashboard('pending','missed')).rows[0];
const originalDay=missed.scheduled_date;
await act(missed); missed=(await dashboard('contacted')).rows[0];
assert.equal(missed.scheduled_date,originalDay); assert.ok(missed.sent_at);
assert.equal((await dashboard()).counts.pendingToday,1);
await db.exec(`reset role; update public.member_subscriptions set end_date=end_date+5 where id='${sub}'; set role authenticated;`);
assert.equal((await dashboard()).counts.today,0); assert.equal((await dashboard('history')).rows.some(x=>x.case_status==='superseded'),true);
console.log('ok: independent next stage, persistent missed date, overdue completion, expiry edit keeps history');

await db.exec(`reset role; insert into public.member_subscriptions(id,organization_id,branch_id,member_id,start_date,end_date)
select '${renewal}',organization_id,branch_id,member_id,end_date+1,end_date+31 from public.member_subscriptions where id='${sub}'; set role authenticated;`);
assert.equal((await dashboard('pending')).total,0);
assert.ok((await dashboard('history')).rows.some(x=>x.case_status==='renewed'));
let timeline=(await query('select public.expiry_reminder_timeline($1,$2) result',[org,member]))[0].result;
assert.ok(timeline.rows.some(x=>x.event_type==='renewed'));
assert.ok(timeline.rows.some(x=>x.event_type==='corrected' && x.note==='Marked the wrong member'));
console.log('ok: early contiguous renewal closes old cases and retains audit/correction timeline');

// A different gym with the same name and phone never leaks.
await db.exec(`reset role;
insert into public.members(id,organization_id,branch_id,first_name,phone_e164) values('${id(40)}','${otherOrg}','${otherBranch}','Alex','+910001');
insert into public.member_subscriptions(id,organization_id,branch_id,member_id,start_date,end_date)
values('${id(41)}','${otherOrg}','${otherBranch}','${id(40)}',(now() at time zone 'America/Los_Angeles')::date-10,(now() at time zone 'America/Los_Angeles')::date+3);
set role authenticated;`);
assert.equal((await query('select public.list_expiry_reminders($1,$2) result',[otherOrg,otherBranch]))[0].result.rows.length,0);
await db.exec('reset role');
const otherReminder=(await query('select id from public.expiry_reminders where organization_id=$1 limit 1',[otherOrg]))[0].id;
await db.exec('set role authenticated');
await assert.rejects(query('select public.act_on_expiry_reminder($1,\'confirm\',0)',[otherReminder]),/access denied/);
await assert.rejects(query('update public.expiry_reminders set status=\'manual_sent\''),/permission denied/);
await db.exec(`set test.actor='${trainer}'`);
assert.equal((await dashboard()).total,0);
await assert.rejects(act(r),/access denied/);
await db.exec(`set test.actor='${owner}'`);
console.log('ok: gym isolation with matching names/phones, direct write denial, trainer denial');

await db.exec(`reset role;
update public.member_subscriptions set status='cancelled' where id='${sub}';
update public.member_subscriptions set end_date=(now() at time zone 'Asia/Kolkata')::date+3,start_date=(now() at time zone 'Asia/Kolkata')::date-2 where id='${renewal}';
insert into public.whatsapp_messages(id,organization_id,member_id,subscription_id,reminder_due_date,reminder_offset_days,origin,status)
select '${id(60)}',organization_id,member_id,id,end_date,3,'cron_reminder','queued' from public.member_subscriptions where id='${renewal}';
set role authenticated;`);
assert.equal((await dashboard()).rows[0].status,'queued');
const priorSent=(await dashboard()).counts.sentToday;
await db.exec(`reset role; update public.whatsapp_messages set status='sent',sent_at=now() where id='${id(60)}'; set role authenticated;`);
assert.equal((await dashboard()).rows[0].status,'accepted'); assert.equal((await dashboard()).counts.sentToday,priorSent);
await db.exec(`reset role; update public.whatsapp_messages set sent_confirmed_at=now() where id='${id(60)}'; set role authenticated;`);
assert.equal((await dashboard()).rows[0].status,'sent'); assert.equal((await dashboard()).counts.sentToday,priorSent+1);
await db.exec(`reset role; update public.whatsapp_messages set status='delivered',delivered_at=now() where id='${id(60)}';
update public.whatsapp_messages set status='failed' where id='${id(60)}'; set role authenticated;`);
assert.equal((await dashboard()).rows[0].status,'delivered');
timeline=(await query('select public.expiry_reminder_timeline($1,$2) result',[org,member]))[0].result;
assert.ok(timeline.rows.some(x=>x.event_type==='cloud_failed'));
console.log('ok: queued, API accepted != sent, webhook send/delivery, late failure cannot erase delivery');

await db.exec(`reset role;
insert into public.members(id,organization_id,branch_id,first_name) select gen_random_uuid(),'${org}','${branch}','Expired '||n from generate_series(1,550) n;
insert into public.member_subscriptions(id,organization_id,branch_id,member_id,start_date,end_date)
select gen_random_uuid(),organization_id,branch_id,id,(now() at time zone 'Asia/Kolkata')::date-40,(now() at time zone 'Asia/Kolkata')::date-2
from public.members where first_name like 'Expired %'; set role authenticated;`);
const first=await dashboard('expired'); const next=await dashboard('expired','all',1);
assert.equal(first.rows.length,20); assert.equal(first.total,550); assert.equal(next.rows.length,20);
assert.equal(new Set([...first.rows,...next.rows].map(x=>x.id)).size,40);
const before=(await query('select count(*)::int n from public.expiry_reminders'))[0].n;
await dashboard(); await dashboard();
assert.equal((await query('select count(*)::int n from public.expiry_reminders'))[0].n,before);
await query('select public.set_expiry_reminder_schedule($1,$2)',[org,[3,2,1,0]]);
assert.deepEqual((await dashboard()).offsets,[3,2,1,0]);
const cloudRow=(await dashboard()).rows[0];
await assert.rejects(act(cloudRow,'correct','Not manual'),/manual confirmation/);
await db.exec(`set test.actor='${staff}'`);
await assert.rejects(query('select public.set_expiry_reminder_schedule($1,$2)',[org,[3,1,0]]),/owner/);
await assert.rejects(act((await dashboard('expired')).rows[0],'archive','Old case'),/owner/);
await db.exec(`set test.actor='${owner}'`);
const oldCase=(await dashboard('expired')).rows[0];
await act(oldCase,'archive','No longer interested');
assert.ok((await dashboard('history')).total>0);
console.log('ok: 550 expired members, bounded pages, stable page identities, refresh idempotence, daily opt-in, owner-only schedule/archive');
await db.exec(`reset role;
grant select,update on public.whatsapp_messages to authenticated;
set role authenticated;`);
await assert.rejects(query('update public.whatsapp_messages set sent_confirmed_at=now() where id=$1',[id(60)]),/only be recorded by WhatsApp/);
await assert.rejects(query('update public.whatsapp_messages set delivered_at=now() where id=$1',[id(60)]),/only be recorded by WhatsApp/);
await db.exec('set role anon');
await assert.rejects(query('select * from public.expiry_reminders'),/permission denied/);
await assert.rejects(query('select public.act_on_expiry_reminder($1,\'confirm\',0)',[r.id]),/permission denied/);
await db.exec('reset role');
const protectedFunctions=await query("select bool_and(not prosecdef) safe from pg_proc where pronamespace='public'::regnamespace and proname in ('act_on_expiry_reminder','set_expiry_reminder_schedule','list_expiry_reminders','expiry_reminder_timeline')");
assert.equal(protectedFunctions[0].safe,true);
assert.ok((await query("select reloptions from pg_class where oid='public.expiry_reminder_dashboard'::regclass"))[0].reloptions.includes('security_invoker=true'));
console.log('ok: forged delivery evidence denied, anonymous access denied, invoker RPCs and RLS view verified');
await db.exec(`insert into public.members(id,organization_id,branch_id,first_name) values('${id(90)}','${org}','${branch}','Failure case');
insert into public.member_subscriptions(id,organization_id,branch_id,member_id,start_date,end_date)
values('${id(91)}','${org}','${branch}','${id(90)}',(now() at time zone 'Asia/Kolkata')::date-10,(now() at time zone 'Asia/Kolkata')::date+1);
insert into public.whatsapp_messages(id,organization_id,member_id,subscription_id,reminder_due_date,reminder_offset_days,origin,status)
select '${id(92)}',organization_id,member_id,id,end_date,1,'cron_reminder','queued' from public.member_subscriptions where id='${id(91)}';
update public.whatsapp_messages set status='failed' where id='${id(92)}';set role authenticated;`);
let failure=(await dashboard()).rows.find(x=>x.member_id===id(90));
assert.equal(failure.status,'failed');assert.equal(failure.completed,false);
await act(failure,'opened'); await act(failure);
failure=(await dashboard()).rows.find(x=>x.member_id===id(90));
assert.equal(failure.status,'manual_sent');
await db.exec(`reset role;update public.member_subscriptions set status='frozen' where id='${id(91)}';set role authenticated;`);
assert.equal((await dashboard('pending')).rows.some(x=>x.member_id===id(90)),false);
await db.exec(`reset role;update public.member_subscriptions set status='active' where id='${id(91)}';`);
await assert.rejects(query(`insert into public.whatsapp_messages(organization_id,member_id,subscription_id,reminder_due_date,reminder_offset_days,origin,status)
select organization_id,member_id,id,end_date,1,'single','processing' from public.member_subscriptions where id=$1`,[id(91)]),/already handled/);
await db.exec(`set role authenticated;`);
failure=(await dashboard()).rows.find(x=>x.member_id===id(90));
assert.equal(failure.status,'manual_sent');
await assert.rejects(query('select public.act_on_expiry_reminder($1,\'correct\',null,\'Reason\')',[failure.id]),/Refresh/);
await db.exec(`reset role;
insert into public.branches values('${id(94)}','${org}','Asia/Kolkata');
insert into public.members(id,organization_id,branch_id,first_name) values('${id(95)}','${org}','${id(94)}','Other branch');
insert into public.member_subscriptions(id,organization_id,branch_id,member_id,start_date,end_date)
values('${id(96)}','${org}','${id(94)}','${id(95)}',(now() at time zone 'Asia/Kolkata')::date-10,(now() at time zone 'Asia/Kolkata')::date+3);
set role authenticated;set test.actor='${staff}';`);
assert.equal((await query('select public.list_expiry_reminders($1,$2) result',[org,id(94)]))[0].result.total,0);
await db.exec('reset role');
await db.exec(`update public.member_subscriptions set end_date=(now() at time zone 'Asia/Kolkata')::date-1 where id='${id(91)}';set role authenticated;set test.actor='${owner}';`);
assert.equal((await query("select public.list_expiry_reminders($1,$2,'expired','Failure case') result",[org,branch]))[0].result.total,1);
await db.exec('reset role');
console.log('ok: failed automation remains actionable, manual recovery, freeze/unfreeze, duplicate Cloud claim denial, version and staff branch isolation');
const verification=await db.exec(readFileSync(new URL('../supabase/apply/0117_verify.sql',import.meta.url),'utf8'));
for(const result of verification) for(const check of result.rows ?? []) {
  if(check.check_name==='realtime installed') continue; // This fixture deliberately has no Realtime publication.
  assert.equal(check.passed,true,check.check_name);
}
assert.equal(readFileSync(new URL('../supabase/apply/0117_combined.sql',import.meta.url),'utf8'),readFileSync(new URL('../supabase/migrations/0117_daily_expiry_reminder_tracking.sql',import.meta.url),'utf8'));
console.log('ok: delivered catalog verification queries and SQL-copy identity');
await db.close();
