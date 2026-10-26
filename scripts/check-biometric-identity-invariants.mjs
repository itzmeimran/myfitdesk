// Focused development invariants for 0134. In-memory Postgres only; never contacts a device or remote DB.
// Reuses the minimal enrollment fixture and applies the real migrations through 0134.
// Owner operations run through `set role authenticated`.
// Run: node scripts/check-biometric-identity-invariants.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
let checks = 0;
async function test(name, run) {
  await run();
  checks++;
  console.log(`PASS ${name}`);
}

const orgA = "a0000000-0000-4000-8000-000000000001";
const orgB = "b0000000-0000-4000-8000-000000000001";
const branchA1 = "a0000000-0000-4000-8000-0000000000b1";
const branchA2 = "a0000000-0000-4000-8000-0000000000b2";
const branchB = "b0000000-0000-4000-8000-0000000000b1";
const ownerA = "a0000000-0000-4000-8000-0000000000f1";
const staffA1 = "a0000000-0000-4000-8000-0000000000f2"; // branch A1 only
const staffA2 = "a0000000-0000-4000-8000-0000000000f4"; // branch A2 only
const trainerA = "a0000000-0000-4000-8000-0000000000f3";
const ownerB = "b0000000-0000-4000-8000-0000000000f1";
const pkgSmart = "e0000000-0000-4000-8000-000000000001";
const smSt1 = "a0000000-0000-4000-8000-0000000000c2";
const smOwner = "a0000000-0000-4000-8000-0000000000c1";

await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth; create schema app;
  grant usage on schema auth, app, public to authenticated, service_role;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user_id', true), '')::uuid $$;
  create function app.is_service_role() returns boolean language sql stable as $$ select coalesce(current_setting('test.service', true), '') = 'yes' $$;
  create function app.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
  create table public.organizations(id uuid primary key, name text);
  create table public.branches(id uuid primary key, organization_id uuid not null references organizations(id),
    timezone text not null default 'Asia/Kolkata', name text, unique (id, organization_id));
  create table public.staff_memberships(id uuid primary key default gen_random_uuid(), user_id uuid, organization_id uuid, role text, branch_id uuid);
  create function app.current_user_org_ids() returns uuid[] language sql stable security definer as
    $$ select coalesce(array_agg(organization_id), '{}') from public.staff_memberships where user_id = auth.uid() $$;
  create function app.current_user_branch_ids() returns uuid[] language sql stable security definer as
    $$ select coalesce(array_agg(b.id), '{}') from public.staff_memberships sm join public.branches b
         on b.organization_id = sm.organization_id and (sm.branch_id is null or sm.branch_id = b.id)
       where sm.user_id = auth.uid() $$;
  create function app.is_owner(p uuid) returns boolean language sql stable security definer as
    $$ select exists(select 1 from public.staff_memberships where user_id = auth.uid() and organization_id = p and role = 'owner') $$;
  create function app.is_owner_or_staff(p uuid) returns boolean language sql stable security definer as
    $$ select exists(select 1 from public.staff_memberships where user_id = auth.uid() and organization_id = p and role in ('owner','staff')) $$;
  create table public.members(
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, branch_id uuid not null,
    first_name text not null, last_name text, phone_e164 text, email text, gender text, deleted_at timestamptz,
    unique (id, organization_id), unique (organization_id, phone_e164));
  alter table public.members enable row level security; alter table public.members force row level security;
  create policy members_select on members for select to authenticated
    using (organization_id = any (app.current_user_org_ids()) and branch_id = any (app.current_user_branch_ids()));
  grant select on public.members to authenticated;
  create table public.platform_packages(id uuid primary key, code text);
  create table public.organization_subscriptions(organization_id uuid primary key, package_id uuid references platform_packages(id),
    status text, current_period_end timestamptz, grace_days integer not null default 3);
  create table public.audit_log(id bigserial primary key, organization_id uuid, actor_id uuid, action text, table_name text, record_id uuid);
  create function app.write_audit() returns trigger language plpgsql security definer as $$
    begin
      insert into public.audit_log(organization_id, actor_id, action, table_name, record_id)
      values (coalesce((to_jsonb(new)->>'organization_id'), (to_jsonb(old)->>'organization_id'))::uuid, auth.uid(), tg_op, tg_table_name,
              coalesce((to_jsonb(new)->>'id'), (to_jsonb(old)->>'id'))::uuid);
      return null;
    end $$;
`);

await db.exec(`
  insert into auth.users values ('${ownerA}'), ('${staffA1}'), ('${staffA2}'), ('${trainerA}'), ('${ownerB}');
  insert into organizations values ('${orgA}', 'Gym A'), ('${orgB}', 'Gym B');
  insert into branches(id, organization_id, name) values
    ('${branchA1}', '${orgA}', 'Main'), ('${branchA2}', '${orgA}', 'Second'), ('${branchB}', '${orgB}', 'B main');
  insert into staff_memberships(id, user_id, organization_id, role, branch_id) values
    ('${smOwner}', '${ownerA}', '${orgA}', 'owner', null), ('${smSt1}', '${staffA1}', '${orgA}', 'staff', '${branchA1}'),
    (gen_random_uuid(), '${staffA2}', '${orgA}', 'staff', '${branchA2}'),
    (gen_random_uuid(), '${trainerA}', '${orgA}', 'trainer', null), (gen_random_uuid(), '${ownerB}', '${orgB}', 'owner', null);
  insert into platform_packages values ('${pkgSmart}', 'smart');
  insert into organization_subscriptions values
    ('${orgA}', '${pkgSmart}', 'active', now() + interval '20 days', 3),
    ('${orgB}', '${pkgSmart}', 'active', now() + interval '20 days', 3);
`);

for (const file of [
  "supabase/migrations/0113_smart_access.sql",
  "supabase/migrations/0115_staff_attendance.sql",
  "supabase/migrations/0121_biometric_devices.sql",
]) {
  await db.exec(readFileSync(file, "utf8"));
}

const rows = async (sql, values = []) => (await db.query(sql, values)).rows;
const scalar = async (sql, values = []) => Object.values((await rows(sql, values))[0] ?? { v: null })[0];
async function as(userId, fn) {
  await db.exec("begin");
  try {
    await db.query("select set_config('test.user_id', $1, true)", [userId]);
    await db.exec("set local role authenticated");
    const result = await fn();
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}
async function asService(fn) {
  await db.exec("begin");
  try {
    await db.exec("select set_config('test.service', 'yes', true)");
    const result = await fn();
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

// Gym A: Smart Access active, one device on each branch. Gym B: active, one device.
await db.exec(`
  update platform_packages set includes_smart_access = true;
  insert into biometric_integrations(organization_id, configuration_status, is_enabled) values
    ('${orgA}', 'verified', true), ('${orgB}', 'verified', true);
`);
const intA = await scalar("select id from biometric_integrations where organization_id = $1", [orgA]);
const intB = await scalar("select id from biometric_integrations where organization_id = $1", [orgB]);
await db.query("insert into biometric_devices(serial, organization_id, integration_id, branch_id) values ('DEV-A1', $1, $2, $3), ('DEV-A2', $1, $2, $4), ('DEV-B1', $5, $6, $7)",
  [orgA, intA, branchA1, branchA2, orgB, intB, branchB]);

const mk = async (org, branch, first, last, phone) =>
  scalar("insert into members(organization_id, branch_id, first_name, last_name, phone_e164) values ($1,$2,$3,$4,$5) returning id", [org, branch, first, last, phone]);
const mLegacy = await mk(orgA, branchA1, "Imran", "Khan", "+919800000009"); // typed in by an owner (9001)
const m1 = await mk(orgA, branchA1, "Asha", "Rao", "+919800000001");
const m2 = await mk(orgA, branchA1, "Ravi", "Iyer", "+919800000002");
const m3 = await mk(orgA, branchA1, "Eve\tPri=9\nC:1:DATA DELETE USERINFO", "O'Neil", "+919800000003");
const mOtherBranch = await mk(orgA, branchA2, "Dev", "Patel", "+919800000004");
const mB = await mk(orgB, branchB, "Bina", "Shah", "+919800000005");

// Mappings that exist BEFORE 0122, to prove the backfill.
await db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'9001')", [orgA, mLegacy, intA]);
await db.query("insert into staff_biometric_enrollments(organization_id, staff_membership_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'5000')", [orgA, smSt1, intA]);

await db.exec(readFileSync("supabase/migrations/0122_biometric_enrollment_and_commands.sql", "utf8"));

const ledger = (id) => rows("select * from biometric_enrollment_ids where integration_id = $1 and enrollment_id = $2", [intA, id]).then((r) => r[0]);
const cmdOf = (id) => rows("select * from biometric_device_commands where id = $1", [id]).then((r) => r[0]);
const NO_SUCH_DEVICE = "00000000-0000-4000-8000-00000000dead";
const idOf = async (serial) => (serial ? ((await scalar("select id from biometric_devices where serial = $1", [serial])) ?? NO_SUCH_DEVICE) : null);
const allocate = async (user, member, serial = null) => {
  const device = await idOf(serial);
  return as(user, () => scalar("select public.allocate_biometric_enrollment($1, $2)", [member, device]));
};
const queue = async (user, kind, serial, member = null, finger = 0) => {
  const device = await idOf(serial);
  return as(user, () => scalar("select public.queue_biometric_command($1, $2, $3, $4)", [kind, device, member, finger]));
};
const claim = (serial) => asService(() => scalar("select public.claim_next_biometric_command($1)", [serial]));
const complete = (serial, cmdId, code, detail = null) =>
  asService(() => scalar("select public.complete_biometric_command($1, $2, $3, $4)", [serial, cmdId, code, detail]));


for (const file of [
 '0124_biometric_enrollment_ids_start_at_one.sql','0125_device_assigned_enrollment_ids.sql',
 '0126_enroll_from_myfitdesk_after_reading_the_device.sql','0127_prepare_device_for_enrollment.sql',
 '0128_signal_relay_front_desk.sql','0129_failed_reenroll_keeps_credential.sql',
 '0130_remove_archived_members_from_the_device.sql','0131_access_control_mode_commands.sql',
]) await db.exec(readFileSync('supabase/migrations/'+file,'utf8'));
await db.exec(`create table member_subscriptions(id uuid primary key default gen_random_uuid(),organization_id uuid,member_id uuid,branch_id uuid,status text,start_date date,end_date date,deleted_at timestamptz);`);
for(const file of ['0132_door_validity_dates.sql','0133_secure_essl_relay.sql'])await db.exec(readFileSync('supabase/migrations/'+file,'utf8'));
await asService(()=>db.query("select public.biometric_note_device_ids('DEV-A1',array['9001'],'synced')"));
await asService(()=>db.query("select public.biometric_note_device_ids('DEV-A2',array['9001'],'synced')"));
const migration=readFileSync('supabase/migrations/0134_device_scoped_biometric_identity.sql','utf8');
await db.exec(migration);
const bind=(member,serial,pin)=>as(ownerA,async()=>scalar('select public.link_member_device_enrollment($1,$2,$3)',[member,await idOf(serial),pin]));
await test('0134: a legacy PIN seen on two devices is not automatically assigned to the gym-wide holder',async()=>{
 assert.equal(await scalar("select count(*)::int from biometric_device_enrollments where enrollment_id='9001'"),0);
});
await bind(mLegacy,'DEV-A1','9001');await bind(mOtherBranch,'DEV-A2','9001');
await test('0134: the same PIN can belong to different members on different devices, without reassignment',async()=>{
 const found=await rows("select device_serial,member_id from biometric_device_enrollments where enrollment_id='9001' order by device_serial");
 assert.deepEqual(found.map(x=>x.member_id),[mLegacy,mOtherBranch]);
 await assert.rejects(bind(m2,'DEV-A1','9001'),/belongs to someone else/);
});
await test('0134: command outcomes update only the originating device identity',async()=>{
 await queue(ownerA,'enroll_face','DEV-A1',mLegacy);await queue(ownerA,'enroll_face','DEV-A2',mOtherBranch);
 const c=await claim('DEV-A1');await complete('DEV-A1',c.device_cmd_id,0);
 const state=await rows("select device_serial,face_status from biometric_device_enrollments where enrollment_id='9001' order by device_serial");
 assert.deepEqual(state.map(x=>x.face_status),['enrolled','pending']);
 const b=await claim('DEV-A2');await complete('DEV-A2',b.device_cmd_id,0);
});
await test('0134: attendance resolves by device and PIN, and stores the originating branch',async()=>{
 const ts=new Date(Date.now()-60000).toISOString();
 const result=await asService(()=>scalar('select public.ingest_biometric_attendance($1,$2,null)',[intA,JSON.stringify([{enrollment_id:'9001',device_id:'DEV-A2',timestamp:ts,type:'check_in'}])]));
 assert.equal(result.accepted,1);
 const event=(await rows('select member_id,recorded_branch_id from member_attendance_events order by received_at desc limit 1'))[0];
 assert.equal(event.member_id,mOtherBranch);assert.equal(event.recorded_branch_id,branchA2);
 const missing=await asService(()=>scalar('select public.ingest_biometric_attendance($1,$2,null)',[intA,JSON.stringify([{enrollment_id:'9001',timestamp:ts,type:'check_in'}])]));
 assert.equal(missing.failed,1);
});
await test('0134: linking cannot cross gyms or the staff operator branch',async()=>{
 await assert.rejects(as(ownerB,async()=>scalar('select public.link_member_device_enrollment($1,$2,$3)',[mLegacy,await idOf('DEV-A1'),'9001'])),/cannot link/);
 await assert.rejects(as(staffA1,async()=>scalar('select public.link_member_device_enrollment($1,$2,$3)',[mOtherBranch,await idOf('DEV-A2'),'9001'])),/cannot link/);
});
await test('0134: staff linking is device-scoped and cannot take a member PIN',async()=>{
 await assert.rejects(as(ownerA,async()=>scalar('select public.link_staff_device_enrollment($1,$2,$3)',[smOwner,await idOf('DEV-A1'),'9001'])),/belongs to someone else/);
 await asService(()=>db.query("select public.biometric_note_device_ids('DEV-A1',array['5002'],'synced')"));
 await as(ownerA,async()=>scalar('select public.link_staff_device_enrollment($1,$2,$3)',[smOwner,await idOf('DEV-A1'),'5002']));
 assert.equal(await scalar("select staff_membership_id from biometric_device_enrollments where device_serial='DEV-A1' and enrollment_id='5002'"),smOwner);
});
await test('0134: archiving the first member never queues a delete for the other device using the same PIN',async()=>{
 await db.query('update members set deleted_at=now() where id=$1',[mLegacy]);
 const deletions=await rows("select device_serial from biometric_device_commands where kind='delete_user' and member_id=$1",[mLegacy]);
 assert.deepEqual(deletions.map(x=>x.device_serial),['DEV-A1']);
 assert.equal(await scalar("select face_status from biometric_device_enrollments where device_serial='DEV-A2' and member_id=$1",[mOtherBranch]),'enrolled');
});
console.log('\n'+checks+' focused device-identity invariants passed');await db.close();
