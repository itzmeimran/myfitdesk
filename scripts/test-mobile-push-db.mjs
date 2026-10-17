// Execute the actual migration in a disposable Postgres (PGlite). No remote
// database, credentials or pushes; explicit low-privilege role checks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
let checks = 0;
async function check(name, work) { await work(); console.log(`PASS ${name}`); checks++; }
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const org = id(1), otherOrg = id(2), branch = id(3), otherBranch = id(4);
const owner = id(11), staff = id(12), trainer = id(13), outsider = id(14);
const session = n => id(n + 100);
const hash = n => n.toString(16).padStart(64,"0");
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create schema app; create schema cron; create schema vault;
  grant usage on schema auth,app,public to authenticated,service_role;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
  create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
  create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz);
  create table auth.sessions(id uuid primary key,user_id uuid references auth.users,not_after timestamptz);
  create table public.organizations(id uuid primary key,deletion_requested_at timestamptz);
  create table public.staff_memberships(id uuid primary key default gen_random_uuid(),user_id uuid,organization_id uuid,branch_id uuid,
    role text,access_status text default 'active',must_change_password boolean default false,deletion_requested_at timestamptz);
  create table public.notifications(id uuid primary key default gen_random_uuid(),organization_id uuid,branch_id uuid,type text,created_by uuid,
    created_at timestamptz default now(),entity_type text,entity_id uuid,title text,description text);
  create table public.notification_reads(notification_id uuid,user_id uuid,primary key(notification_id,user_id));
  create table vault.decrypted_secrets(name text,decrypted_secret text);
  create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
  grant select,insert,update,delete on public.notifications to service_role;
`);
await check("0116 compiles against Postgres", async () => {
  await db.exec(readFileSync(new URL("../supabase/migrations/0116_mobile_background_push.sql",import.meta.url),"utf8"));
});
await db.query("insert into public.organizations(id) values ($1),($2)",[org,otherOrg]);
for (const user of [owner,staff,trainer,outsider]) {
  await db.query("insert into auth.users(id) values ($1)",[user]);
  await db.query("insert into auth.sessions(id,user_id) values ($1,$2)",[session(Number(user.slice(-2))),user]);
}
for (const [user,role,userOrg,branchId] of [[owner,"owner",org,null],[staff,"staff",org,branch],[trainer,"trainer",org,branch],[outsider,"owner",otherOrg,null]]) {
  await db.query("insert into public.staff_memberships(user_id,organization_id,branch_id,role) values ($1,$2,$3,$4)",[user,userOrg,branchId,role]);
}
async function claims(user, sessionId = session(Number(user.slice(-2)))) {
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user,session_id:sessionId,role:"authenticated"})]);
}
async function asRole(role, work) { await db.exec(`set role ${role}`); try { return await work(); } finally { await db.exec("reset role"); } }
async function register(user, install, organization = org, token = `ExpoPushToken[token_${install}]`) {
  await claims(user);
  return asRole("authenticated", () => db.query("select public.register_mobile_push_device($1,$2,$3)",[hash(install),organization,token]));
}
async function event({ type="member_added", author=outsider, branchId=branch, organization=org, at } = {}) {
  const result = await db.query("insert into public.notifications(organization_id,branch_id,type,created_by,created_at,title) values ($1,$2,$3,$4,coalesce($5::timestamptz,now()),'Activity') returning id",[organization,branchId,type,author,at ?? null]);
  return result.rows[0].id;
}
async function count(table, where = "true", params = []) { return Number((await db.query(`select count(*) as n from public.${table} where ${where}`,params)).rows[0].n); }
await check("token and queue tables enforce RLS with no client table grants", async () => {
  for (const role of ["anon","authenticated"]) {
    await assert.rejects(asRole(role, () => db.query("select * from public.mobile_push_devices")),/permission denied/);
    await assert.rejects(asRole(role, () => db.query("select * from public.mobile_push_jobs")),/permission denied/);
    await assert.rejects(asRole(role, () => db.query("select public.claim_mobile_push_jobs()")),/permission denied/);
    await assert.rejects(asRole(role, () => db.query("select app.dispatch_mobile_push()")),/permission denied/);
  }
  const result = await db.query("select relrowsecurity from pg_class where oid in ('public.mobile_push_devices'::regclass,'public.mobile_push_jobs'::regclass)");
  assert.ok(result.rows.every(r => r.relrowsecurity));
});
await check("registration requires an actual live session and active organization membership", async () => {
  await assert.rejects(register(outsider,9),/active workspace/);
  await claims(owner,id(999));
  await assert.rejects(asRole("authenticated", () => db.query("select public.register_mobile_push_device($1,$2,$3)",[hash(9),org,"ExpoPushToken[token_9]"])),/active workspace/);
  await register(owner,1); await register(staff,2); await register(trainer,3);
  const result = await db.query("select user_id,session_id from public.mobile_push_devices where installation_hash=$1",[hash(1)]);
  assert.equal(result.rows[0].user_id,owner); assert.equal(result.rows[0].session_id,session(11));
});
await check("self actions, foreign gyms, branch access and payment privacy govern enqueue", async () => {
  const own = await event({author:owner});
  assert.equal(await count("mobile_push_jobs","notification_id=$1 and installation_hash=$2",[own,hash(1)]),0);
  const payment = await event({type:"payment_received",author:staff});
  assert.equal(await count("mobile_push_jobs","notification_id=$1",[payment]),1);
  const other = await event({branchId:otherBranch});
  assert.equal(await count("mobile_push_jobs","notification_id=$1",[other]),1);
  const foreign = await event({organization:otherOrg});
  assert.equal(await count("mobile_push_jobs","notification_id=$1",[foreign]),0);
  const normal = await event();
  assert.equal(await count("mobile_push_jobs","notification_id=$1",[normal]),3);
});
await check("disabled, deleted, banned, expired and read activity is ineligible at delivery time", async () => {
  const notification = await event();
  const allowed = async () => (await db.query("select app.mobile_push_allowed(d,n) as ok from public.mobile_push_devices d,public.notifications n where d.installation_hash=$1 and n.id=$2",[hash(2),notification])).rows[0].ok;
  assert.equal(await allowed(),true);
  for (const [table, column, value, reset, where] of [
    ["staff_memberships","access_status","'disabled'","'active'",`user_id='${staff}'`],
    ["staff_memberships","deletion_requested_at","now()","null",`user_id='${staff}'`],
    ["organizations","deletion_requested_at","now()","null",`id='${org}'`],
    ["mobile_push_devices","expires_at","now()-interval '1 second'","now()+interval '1 day'",`installation_hash='${hash(2)}'`],
  ]) {
    await db.exec(`update public.${table} set ${column}=${value} where ${where}`);
    assert.equal(await allowed(),false,`${table}.${column}`);
    await db.exec(`update public.${table} set ${column}=${reset} where ${where}`);
  }
  await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[staff]);
  assert.equal(await allowed(),false);
  await db.query("update auth.users set banned_until=null where id=$1",[staff]);
  await db.query("insert into public.notification_reads values ($1,$2)",[notification,staff]);
  assert.equal(await allowed(),false);
});
await check("a scope/token change atomically discards old queued jobs", async () => {
  assert.ok(await count("mobile_push_jobs","installation_hash=$1",[hash(1)]) > 0);
  await register(outsider,1,otherOrg,"ExpoPushToken[changed]");
  assert.equal(await count("mobile_push_jobs","installation_hash=$1",[hash(1)]),0);
  await claims(owner);
  await asRole("authenticated", () => db.query("select public.unregister_mobile_push_device($1)",[hash(1)]));
  assert.equal(await count("mobile_push_devices","installation_hash=$1 and user_id=$2",[hash(1),outsider]),1);
});
await check("service claims are leased, exclude revoked access, and immediate check covers every source", async () => {
  await db.exec("delete from public.mobile_push_jobs");
  await event();
  await db.exec("update public.mobile_push_jobs set available_at=now()-interval '1 second'");
  const claim = (await asRole("service_role", () => db.query("select public.claim_mobile_push_jobs() as result"))).rows[0].result;
  assert.ok(claim.jobs.length); assert.ok(claim.lease);
  const ids = claim.jobs.map(j => j.notification_id);
  const current = async () => (await asRole("service_role", () => db.query("select public.mobile_push_claim_is_current($1,$2,$3) as ok",[claim.device.installation_hash,claim.lease,ids]))).rows[0].ok;
  assert.equal(await current(),true);
  await db.query("update public.staff_memberships set access_status='disabled' where user_id=$1",[claim.device.user_id]);
  assert.equal(await current(),false);
  await db.query("update public.staff_memberships set access_status='active' where user_id=$1",[claim.device.user_id]);
  const second = (await asRole("service_role", () => db.query("select public.claim_mobile_push_jobs() as result"))).rows[0].result;
  assert.notEqual(second?.device.installation_hash,claim.device.installation_hash);
});
await check("revoking a session removes its device and pending work", async () => {
  assert.equal(await count("mobile_push_devices","user_id=$1",[trainer]),1);
  await db.query("delete from auth.sessions where id=$1",[session(13)]);
  assert.equal(await count("mobile_push_devices","user_id=$1",[trainer]),0);
  assert.equal(await count("mobile_push_jobs","installation_hash=$1",[hash(3)]),0);
});
await check("an old session cannot unregister a newer login on the same install", async () => {
  await db.query("insert into auth.sessions(id,user_id) values ($1,$2)",[id(999),outsider]);
  await claims(outsider,id(999));
  await asRole("authenticated", () => db.query("select public.register_mobile_push_device($1,$2,$3)",[hash(1),otherOrg,"ExpoPushToken[changed]"]));
  await claims(outsider);
  await asRole("authenticated", () => db.query("select public.unregister_mobile_push_device($1)",[hash(1)]));
  assert.equal(await count("mobile_push_devices","installation_hash=$1",[hash(1)]),1);
});
await db.close();
console.log(`${checks} mobile push database checks passed.`);
