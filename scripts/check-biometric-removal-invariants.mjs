// Focused development invariants for 0135. In-memory Postgres only; never contacts a device or remote DB.
// Uses the minimal enrollment fixture and real migrations through 0135.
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

await db.exec(readFileSync('supabase/migrations/0135_verified_biometric_inventory.sql','utf8'));

await db.exec("update biometric_devices set push_dialect='acc'");
const devA = await idOf('DEV-A1');
const ready = () => scalar('select app.biometric_inventory_ready($1)',[devA]);
const stage = (pins,id) => asService(()=>scalar("select public.record_biometric_inventory_ids('DEV-A1',$1,$2)",[pins,id]));
async function beginRead() {
 await db.exec("update biometric_device_commands set completed_at=now()-interval '1 minute' where kind='sync_users' and status in ('failed','expired')");
 const id=await queue(ownerA,'sync_users','DEV-A1');
 const sent=await claim('DEV-A1');
 assert.equal(sent.id,id);
 return sent;
}
async function snapshot(pins) {
 const c=await beginRead();
 assert.equal(await stage(pins,c.device_cmd_id),true);
 await complete('DEV-A1',c.device_cmd_id,pins.length);
 assert.equal(await ready(),true);
}

for (const file of ['0136_verified_biometric_installation.sql','0137_reconcile_biometric_validity.sql','0138_guarded_biometric_removal.sql']) await db.exec(readFileSync('supabase/migrations/'+file,'utf8'));

await snapshot(['9001','77','88']);await bind(mLegacy,'DEV-A1','9001');await bind(m1,'DEV-A1','77');
await bind(mOtherBranch,'DEV-A2','9001');
await db.query("update biometric_device_enrollments set face_status='enrolled',face_enrolled_at=now() where member_id=$1",[mOtherBranch]);
const archive=id=>db.query('update members set deleted_at=now() where id=$1',[id]);
const cap=serial=>db.query("update biometric_devices set firmware='test-fw',scoped_removal_firmware='test-fw',scoped_removal_verified_at=now() where serial=$1",[serial]);
const checkFor=id=>scalar('select status from app.biometric_removal_checks where command_id=$1',[id]);
async function finishRead(serial,pins) {
 const c=await claim(serial);assert.ok(c);assert.equal((await cmdOf(c.id)).kind,'sync_users');
 await asService(()=>scalar('select public.record_biometric_inventory_ids($1,$2,$3)',[serial,pins,c.device_cmd_id]));
 await complete(serial,c.device_cmd_id,pins.length);return c;
}
await test('0138: physical removal waits for firmware scope acceptance',async()=>{
 await archive(mLegacy);assert.equal(await claim('DEV-A1'),null);
 assert.equal(await scalar("select count(*)::int from biometric_device_commands where member_id=$1 and status='sent'",[mLegacy]),0);
 await cap('DEV-A1');
});
let removal;
await test('0138: deletion snapshots exactly one device and one PIN',async()=>{
 removal=await claim('DEV-A1');assert.equal(removal.command,'DATA DELETE user Pin=9001');
 const r=(await rows('select * from app.biometric_removal_checks where command_id=$1',[removal.id]))[0];
 assert.deepEqual(r.before_ids,['77','88','9001']);assert.deepEqual(r.expected_ids,['77','88']);
 assert.equal(await ready(),false);
});
await test('0138: successful acknowledgement still requires a complete post-removal read',async()=>{
 await complete('DEV-A1',removal.device_cmd_id,0);assert.equal(await checkFor(removal.id),'awaiting_read');
 await finishRead('DEV-A1',['77','88']);assert.equal(await checkFor(removal.id),'verified');
 assert.equal(await scalar("select face_status from biometric_device_enrollments where device_serial='DEV-A2' and enrollment_id='9001'"),'enrolled');
 const auth=await claim('DEV-A1');assert.equal(auth.command,'DATA DELETE userauthorize Pin=9001');await complete('DEV-A1',auth.device_cmd_id,0);
});
await test('0138: a restored member can enroll again only after confirmed absence',async()=>{
 await db.query('update members set deleted_at=null where id=$1',[mLegacy]);
 const id=await queue(ownerA,'enroll_face','DEV-A1',mLegacy);assert.equal((await cmdOf(id)).kind,'enroll_face');
 const e=(await rows('select * from biometric_device_enrollments where member_id=$1 and device_id=$2',[mLegacy,devA]))[0];
 assert.equal(e.source,'allocated');assert.equal(e.is_present,false);assert.equal(e.enabled,true);
 assert.equal(await scalar("select count(*)::int from biometric_device_commands where member_id=$1 and kind='upsert_user' and status='queued'",[mLegacy]),1);
 await db.query("update biometric_device_commands set status='cancelled',completed_at=now() where member_id=$1 and status='queued'",[mLegacy]);
});
await test('0138: unexpected loss of another PIN quarantines this device, not another gym/device',async()=>{
 await archive(m1);const c=await claim('DEV-A1');assert.equal(c.command,'DATA DELETE user Pin=77');
 await complete('DEV-A1',c.device_cmd_id,0);await finishRead('DEV-A1',[]);
 assert.equal(await checkFor(c.id),'mismatch');
 assert.equal(await scalar("select writes_quarantined_at is not null from biometric_devices where serial='DEV-A1'"),true);
 assert.equal(await scalar("select count(*)::int from biometric_devices where serial<>'DEV-A1' and writes_quarantined_at is not null"),0);
 await assert.rejects(queue(ownerA,'enroll_face','DEV-A1',m2),/paused for review/);
});
await test('0138: a lost acknowledgement is resolved by inventory before any retry',async()=>{
 const id=await queue(ownerA,'sync_users','DEV-A2');let c=await claim('DEV-A2');assert.equal(c.id,id);
 await asService(()=>scalar("select public.record_biometric_inventory_ids('DEV-A2',array['9001','9010'],$1)",[c.device_cmd_id]));await complete('DEV-A2',c.device_cmd_id,2);
 await cap('DEV-A2');await archive(mOtherBranch);c=await claim('DEV-A2');assert.equal(c.command,'DATA DELETE user Pin=9001');
 await db.query("update biometric_device_commands set sent_at=now()-interval '3 minutes' where id=$1",[c.id]);
 await finishRead('DEV-A2',['9010']);assert.equal(await checkFor(c.id),'verified');
 assert.equal((await cmdOf(c.id)).status,'succeeded');assert.equal((await cmdOf(c.id)).attempts,1);
});
await test('0138: a member branch change revokes only their old-device permission, preserving biometrics',async()=>{
 // Use another confirmed A1 identity; no physical command is sent on its quarantined device.
 await db.query("insert into biometric_device_users(organization_id,integration_id,device_serial,enrollment_id) values($1,$2,'DEV-A1','88')",[orgA,intA]);
 await bind(m3,'DEV-A1','88');await db.query('update members set branch_id=$1 where id=$2',[branchA2,m3]);
 assert.equal(await scalar("select enabled from biometric_device_enrollments where member_id=$1",[m3]),false);
 const cmds=await rows("select kind from biometric_device_commands where member_id=$1 and status='queued'",[m3]);
 assert.deepEqual(cmds.map(x=>x.kind),['delete_authorization']);
});
await test('0138: device movement cancels stale commands and disables old attribution without physical deletion',async()=>{
 const before=await scalar("select count(*)::int from biometric_device_commands where device_serial='DEV-A2' and kind='delete_user'");
 await db.query("update biometric_devices set branch_id=$1 where serial='DEV-A2'",[branchA1]);
 assert.equal(await scalar("select count(*)::int from biometric_device_commands where device_serial='DEV-A2' and status in('queued','sent')"),0);
 assert.equal(await scalar("select count(*)::int from biometric_device_enrollments where device_serial='DEV-A2' and enabled"),0);
 assert.equal(await scalar("select count(*)::int from biometric_device_commands where device_serial='DEV-A2' and kind='delete_user'"),before);
 assert.equal(await scalar("select scoped_removal_verified_at from biometric_devices where serial='DEV-A2'"),null);
});
await test('0138: a registration with retained identities cannot be reassigned to another gym',async()=>{
 await assert.rejects(db.query("update biometric_devices set organization_id=$1,integration_id=$2,branch_id=$3 where id=$4",[orgB,intB,branchB,devA]),/Unlink the old registration/);
 assert.equal(await scalar('select organization_id from biometric_devices where id=$1',[devA]),orgA);
});
await test('0138: private removal proof and helper access remain closed',async()=>{
 assert.equal(await scalar("select has_table_privilege('authenticated','app.biometric_removal_checks','select')"),false);
 assert.equal(await scalar("select has_function_privilege('service_role','app.finish_biometric_inventory_before_removal(uuid,integer)','execute')"),false);
});
await test('0171: replacement is device-scoped, branch-scoped and waits for before/after proof',async()=>{
 await db.exec(readFileSync('supabase/migrations/0171_biometric_enrollment_id_replacement_safety.sql','utf8'));
 const member=await mk(orgA,branchA1,'Replace','Safely','+919800000077');
 await db.query("insert into biometric_devices(serial,organization_id,integration_id,branch_id,push_dialect,firmware,scoped_removal_firmware,scoped_removal_verified_at) values ('DEV-R1',$1,$2,$3,'acc','test-fw','test-fw',now()),('DEV-R2',$1,$2,$3,'acc','test-fw','test-fw',now())",[orgA,intA,branchA1]);
 const r1=await idOf('DEV-R1');
 async function replacementSnapshot(serial,pins){
  const id=await queue(ownerA,'sync_users',serial);const sent=await claim(serial);assert.equal(sent.id,id);
  await asService(()=>scalar('select public.record_biometric_inventory_ids($1,$2,$3)',[serial,pins,sent.device_cmd_id]));
  await complete(serial,sent.device_cmd_id,pins.length);
 }
 await replacementSnapshot('DEV-R1',['OLD-R1','NEW-R1']);
 await replacementSnapshot('DEV-R2',['OTHER-R2']);
 await bind(member,'DEV-R1','OLD-R1');
 await bind(member,'DEV-R2','OTHER-R2');
 await assert.rejects(db.query("update member_biometric_enrollments set essl_enrollment_id='EDITED' where member_id=$1",[member]),/cannot be edited/);
 await assert.rejects(db.query('delete from member_biometric_enrollments where member_id=$1',[member]),/Remove this member from each device/);
 await assert.rejects(as(staffA2,()=>scalar('select public.remove_member_device_enrollment($1,$2)',[member,r1])),/cannot remove/);
 await assert.rejects(as(ownerB,()=>scalar('select public.remove_member_device_enrollment($1,$2)',[member,r1])),/cannot remove/);
 assert.equal(await as(staffA1,()=>scalar('select public.remove_member_device_enrollment($1,$2)',[member,r1])),1);
 assert.equal(await scalar("select disabled_reason from biometric_device_enrollments where device_id=$1 and member_id=$2",[r1,member]),'replacement_requested');
 assert.equal(await scalar("select enabled from biometric_device_enrollments where device_serial='DEV-R2' and member_id=$1",[member]),true,'another device stays linked');
 await assert.rejects(as(ownerA,()=>scalar('select public.link_member_device_enrollment($1,$2,$3)',[member,r1,'NEW-R1'])),/still being removed/);
 const removed=await claim('DEV-R1');assert.equal(removed.command,'DATA DELETE user Pin=OLD-R1');
 await complete('DEV-R1',removed.device_cmd_id,0);
 await finishRead('DEV-R1',['NEW-R1']);
 assert.equal(await checkFor(removed.id),'verified');
 assert.equal(await scalar("select disabled_reason from biometric_device_enrollments where device_id=$1 and member_id=$2",[r1,member]),'replacement_removed');
 await as(ownerA,()=>scalar('select public.link_member_device_enrollment($1,$2,$3)',[member,r1,'NEW-R1']));
 assert.equal(await scalar("select count(*)::int from biometric_device_enrollments where device_id=$1 and enrollment_id='OLD-R1'",[r1]),0,'retired identity row is gone');
 assert.equal(await scalar("select enabled from biometric_device_enrollments where device_id=$1 and enrollment_id='NEW-R1'",[r1]),true);
 assert.equal(await scalar("select enabled from biometric_device_enrollments where device_serial='DEV-R2' and member_id=$1",[member]),true,'replacement never changes another device');
});
console.log(`${checks} removal invariants passed`);await db.close();
