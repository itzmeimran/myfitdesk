// Migration 0122 (enrollment-ID ledger and device command queue) against a real
// Postgres (PGlite), applied on top of the real 0113, 0115 and 0121. RLS is
// exercised through `set role authenticated`, never as the superuser.
// Run: node scripts/test-biometric-enrollment-db.mjs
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

// ── Ledger ──
await test("existing member and staff mappings are backfilled into the ledger as manual", async () => {
  const member = await ledger("9001");
  assert.equal(member.holder, "member");
  assert.equal(member.member_id, mLegacy);
  assert.equal(member.source, "manual");
  const staff = await ledger("5000");
  assert.equal(staff.holder, "staff");
  assert.equal(staff.staff_membership_id, smSt1);
});

await test("new mappings keep the ledger in step; unlinking frees the person but never the ID", async () => {
  await db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'7777')", [orgA, m3, intA]);
  assert.equal((await ledger("7777")).member_id, m3);
  await db.query("delete from member_biometric_enrollments where integration_id = $1 and essl_enrollment_id = '7777'", [intA]);
  const row = await ledger("7777");
  assert.equal(row.holder, "unassigned");
  assert.equal(row.member_id, null);
  await db.query("insert into staff_biometric_enrollments(organization_id, staff_membership_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'5001')", [orgA, smOwner, intA]);
  assert.equal((await ledger("5001")).holder, "staff");
  await db.query("delete from staff_biometric_enrollments where essl_enrollment_id = '5001'");
  assert.equal((await ledger("5001")).holder, "unassigned");
  await db.query("delete from biometric_enrollment_ids where enrollment_id in ('7777', '5001')");
});

await test("an ID's key fields can never change", async () => {
  await assert.rejects(db.query("update biometric_enrollment_ids set enrollment_id = '1' where enrollment_id = '9001'"), /cannot be changed/);
  await assert.rejects(db.query("update biometric_enrollment_ids set organization_id = $1 where enrollment_id = '9001'", [orgB]), /cannot be changed/);
});

// ── Allocation ──
await test("allocation hands out the lowest free number at or above the floor, ignoring far-off manual IDs", async () => {
  const first = await allocate(ownerA, m1, "DEV-A1");
  assert.deepEqual(first, { enrollment_id: "1001", allocated: true });
  const second = await allocate(ownerA, m2);
  assert.equal(second.enrollment_id, "1002");
  const row = await ledger("1001");
  assert.equal(row.source, "allocated");
  assert.equal(row.holder, "member");
  assert.equal(row.origin_device_serial, "DEV-A1");
  assert.equal(await scalar("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [m1]), "1001", "the mapping that attendance uses exists too");
});

await test("allocation is idempotent: asking again returns the same ID", async () => {
  assert.deepEqual(await allocate(ownerA, m1), { enrollment_id: "1001", allocated: false });
  assert.equal(await scalar("select count(*)::int from biometric_enrollment_ids where member_id = $1", [m1]), 1);
});

await test("allocation skips IDs the device is known to hold, fills gaps, and never reuses a freed ID", async () => {
  await db.query("insert into biometric_enrollment_ids(organization_id, integration_id, enrollment_id, source) values ($1,$2,'1003','discovered'), ($1,$2,'1005','discovered')", [orgA, intA]);
  const m = await allocate(ownerA, m3);
  assert.equal(m.enrollment_id, "1004", "1003 is taken by a device user, 1004 is the first free");
  await db.query("delete from member_biometric_enrollments where member_id = $1", [m3]);
  const mNew = await mk(orgA, branchA1, "Nia", "Das", "+919800000006");
  assert.equal((await allocate(ownerA, mNew)).enrollment_id, "1006", "1004 stays occupied after unlinking; 1005 is taken; next is 1006");
  await db.query("update biometric_integrations set enrollment_id_floor = 2000 where id = $1", [intA]);
  const mFloor = await mk(orgA, branchA1, "Omar", "Ali", "+919800000007");
  assert.equal((await allocate(ownerA, mFloor)).enrollment_id, "2000", "the floor is respected");
  await db.query("update biometric_integrations set enrollment_id_floor = 1001 where id = $1", [intA]);
});

await test("allocation numbering is per gym: another gym starts at its own floor", async () => {
  assert.equal((await allocate(ownerB, mB)).enrollment_id, "1001");
});

await test("allocation is refused for trainers, other branches' staff, other gyms, deleted members and inactive gyms", async () => {
  await assert.rejects(allocate(trainerA, mOtherBranch), /cannot enroll/);
  await assert.rejects(allocate(staffA1, mOtherBranch), /cannot enroll/);
  await assert.rejects(allocate(ownerB, m2), /cannot enroll/);
  await assert.rejects(asService(() => db.query("select public.allocate_biometric_enrollment($1, null)", [m2])), /cannot enroll/, "no signed-in user");
  const gone = await mk(orgA, branchA1, "Gone", "Away", "+919800000008");
  await db.query("update members set deleted_at = now() where id = $1", [gone]);
  await assert.rejects(allocate(ownerA, gone), /Member not found/);
  await db.query("update biometric_integrations set is_enabled = false where id = $1", [intA]);
  await assert.rejects(allocate(ownerA, mOtherBranch), /not active/);
  await db.query("update biometric_integrations set is_enabled = true where id = $1", [intA]);
});

await test("a staff member can enroll members of their own branch", async () => {
  const m = await mk(orgA, branchA1, "Sam", "Roy", "+919800000010");
  assert.equal((await allocate(staffA1, m)).allocated, true);
});

// ── Discovery ──
await test("IDs seen on a device are recorded as discovered, once, and never for unlinked devices", async () => {
  const added = await asService(() => scalar("select public.biometric_note_device_ids('dev-a1', array['3001','3002','3001','bad id!',' 3003 ','9001'])"));
  assert.equal(added, 3, "3001, 3002 and 3003 are new; 9001 is already known; the bad one is ignored");
  assert.equal((await ledger("3001")).source, "discovered");
  assert.equal((await ledger("3001")).holder, "unassigned");
  assert.equal(await asService(() => scalar("select public.biometric_note_device_ids('NOT-LINKED', array['4001'])")), 0);
  assert.equal(await asService(() => scalar("select public.biometric_note_device_ids('DEV-A1', array['3001','3002'])")), 0, "idempotent");
  await assert.rejects(db.query("select public.biometric_note_device_ids('DEV-A1', array['1'])"), /Not authorized/);
});

// ── Linking an unassigned ID to a member (the Smart Access page) ──
await test("an owner links a discovered ID to a member: the ledger follows, the source stays, nobody else can take it", async () => {
  const who = await mk(orgA, branchA1, "Imran", "Test", "+919800000031");
  const other = await mk(orgA, branchA1, "Second", "Person", "+919800000032");
  assert.equal((await ledger("3002")).holder, "unassigned");
  await as(ownerA, () => db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'3002')", [orgA, who, intA]));
  const row = await ledger("3002");
  assert.equal(row.holder, "member");
  assert.equal(row.member_id, who);
  assert.equal(row.source, "discovered", "it was found on the device, and still was");
  await assert.rejects(
    as(ownerA, () => db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'3002')", [orgA, other, intA])),
    /member_biometric_enrollments_enrollment_key|linked to/,
    "a second member cannot take a linked ID",
  );
  await assert.rejects(
    as(ownerA, () => db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'3003')", [orgA, who, intA])),
    /member_biometric_enrollments_member_key|already/,
    "a member with an ID is not silently re-pointed by a plain insert",
  );
  assert.equal((await ledger("3002")).member_id, who, "the refused insert changed nothing");
  assert.equal((await ledger("3003")).holder, "unassigned");
});

await test("a linked ID leaves the owner's unassigned list, and staff and trainers never see that list", async () => {
  const unassigned = await as(ownerA, () => rows("select enrollment_id from biometric_enrollment_ids where holder = 'unassigned' order by 1"));
  assert.ok(!unassigned.some((r) => r.enrollment_id === "3002"));
  assert.ok(unassigned.some((r) => r.enrollment_id === "3003"));
  const staff = await as(staffA1, () => rows("select enrollment_id from biometric_enrollment_ids where holder = 'unassigned'"));
  assert.equal(staff.length, 0);
  const trainer = await as(trainerA, () => rows("select enrollment_id from biometric_enrollment_ids where holder = 'unassigned'"));
  assert.equal(trainer.length, 0);
});

// ── Queueing ──
await test("command text comes from fixed templates and a validated ID", async () => {
  const id = await queue(ownerA, "enroll_face", "DEV-A1", m1);
  const cmd = await cmdOf(id);
  assert.equal(cmd.command_text, "ENROLL_BIO TYPE=9\tNO=0\tPIN=1001\tRETRY=3\tOVERWRITE=1");
  assert.equal(cmd.status, "queued");
  assert.equal(cmd.enrollment_id, "1001");
  assert.equal((await ledger("1001")).face_status, "pending");
  await db.query("update biometric_device_commands set status = 'cancelled' where id = $1", [id]);
  await db.query("update biometric_enrollment_ids set face_status = 'none' where enrollment_id = '1001'");
});

await test("a member's name cannot smuggle extra fields or commands into the device command", async () => {
  // m3's first name is: Eve<TAB>Pri=9<LF>C:1:DATA DELETE USERINFO
  await allocate(ownerA, m3);
  const id = await queue(ownerA, "upsert_user", "DEV-A1", m3);
  const { command_text: text, enrollment_id: enrollment } = await cmdOf(id);
  assert.equal(text.split(/\r?\n/).length, 1, "a single line");
  const fields = text.split("	");
  assert.deepEqual(
    fields.map((f) => f.split("=")[0]),
    ["DATA UPDATE USERINFO PIN", "Name", "Pri", "Passwd", "Card", "Grp", "TZ", "Verify", "ViceCard", "StartDatetime", "EndDatetime"],
    "exactly the fixed field list, in order",
  );
  assert.equal(fields[0], `DATA UPDATE USERINFO PIN=${enrollment}`);
  assert.equal(fields[2], "Pri=0", "the name could not change the privilege");
  const name = fields[1].slice("Name=".length);
  assert.match(name, /^[A-Za-z0-9 .'-]{1,24}$/, "the name keeps only plain characters, so no separator, '=' or ':' survives");
  await db.query("update biometric_device_commands set status = 'cancelled' where id = $1", [id]);
});

await test("the same command cannot be queued twice at once", async () => {
  const id = await queue(ownerA, "enroll_face", "DEV-A1", m2);
  await assert.rejects(queue(ownerA, "enroll_face", "DEV-A1", m2), /already waiting/);
  await db.query("update biometric_device_commands set status = 'cancelled' where id = $1", [id]);
  await db.query("update biometric_enrollment_ids set face_status = 'none' where member_id = $1", [m2]);
});

await test("upsert_user is refused for an ID that already existed on the device", async () => {
  await assert.rejects(queue(ownerA, "upsert_user", "DEV-A1", mLegacy), /will not overwrite/);
  const id = await queue(ownerA, "enroll_face", "DEV-A1", mLegacy);
  assert.match((await cmdOf(id)).command_text, /PIN=9001\t/, "re-enrolling the holder's own biometrics is allowed");
  await db.query("update biometric_device_commands set status = 'cancelled' where id = $1", [id]);
});

await test("fingerprint enrollment validates the finger number and uses the proven shape", async () => {
  const id = await queue(ownerA, "enroll_fingerprint", "DEV-A1", m1, 3);
  assert.equal((await cmdOf(id)).command_text, "ENROLL_FP PIN=1001\tFID=3\tRETRY=3\tOVERWRITE=1");
  await db.query("update biometric_device_commands set status = 'cancelled' where id = $1", [id]);
  await assert.rejects(queue(ownerA, "enroll_fingerprint", "DEV-A1", m1, 10), /Finger number/);
});

await test("there is no way to queue a delete or any command that is not on the list", async () => {
  for (const kind of ["delete_face", "delete_user", "DATA DELETE USERINFO", "reboot", ""]) {
    await assert.rejects(queue(ownerA, kind, "DEV-A1", m1), /Unsupported command/);
  }
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where command_text ilike 'DATA DELETE%' or kind ilike '%delete%'"), 0);
  await assert.rejects(db.query("insert into biometric_device_commands(organization_id, integration_id, device_serial, kind, command_text) values ($1,$2,'DEV-A1','delete_face','DATA DELETE BIODATA')", [orgA, intA]), /violates check constraint/);
});

await test("queueing respects the gym, the branch, the role and whether the device is active", async () => {
  await assert.rejects(queue(ownerB, "enroll_face", "DEV-A1", m1), /cannot send commands/);
  await assert.rejects(queue(staffA1, "enroll_face", "DEV-A2", mOtherBranch), /cannot send commands/, "staff reach only their own branch's device");
  await assert.rejects(queue(trainerA, "enroll_face", "DEV-A1", m1), /cannot send commands/);
  await assert.rejects(queue(ownerA, "enroll_face", "DEV-UNKNOWN", m1), /not linked/);
  await assert.rejects(queue(ownerA, "enroll_face", "DEV-A1", mB), /Member not found/, "a member of another gym");
  await assert.rejects(queue(staffA1, "info", "DEV-A1"), /Only the owner/);
  await db.query("update biometric_devices set status = 'disabled' where serial = 'DEV-A1'");
  await assert.rejects(queue(ownerA, "enroll_face", "DEV-A1", m1), /disabled/);
  await db.query("update biometric_devices set status = 'active' where serial = 'DEV-A1'");
  await db.query("update biometric_integrations set is_enabled = false where id = $1", [intA]);
  await assert.rejects(queue(ownerA, "enroll_face", "DEV-A1", m1), /not active/);
  await db.query("update biometric_integrations set is_enabled = true where id = $1", [intA]);
  const info = await queue(ownerA, "info", "DEV-A1");
  assert.equal((await cmdOf(info)).command_text, "INFO");
  await db.query("update biometric_device_commands set status = 'cancelled' where id = $1", [info]);
});

await test("clients cannot write the ledger or the queue directly", async () => {
  await assert.rejects(as(ownerA, () => db.query("insert into biometric_device_commands(organization_id, integration_id, device_serial, kind, command_text) values ($1,$2,'DEV-A1','info','INFO')", [orgA, intA])), /permission denied/);
  await assert.rejects(as(ownerA, () => db.query("update biometric_enrollment_ids set face_status = 'enrolled'")), /permission denied/);
  await assert.rejects(as(ownerA, () => db.query("select public.claim_next_biometric_command('DEV-A1')")), /permission denied/);
  await assert.rejects(as(ownerA, () => db.query("select public.complete_biometric_command('DEV-A1', 1, 0)")), /permission denied/);
  await assert.rejects(as(ownerA, () => db.query("select app.biometric_command_text('info', null)")), /permission denied/);
});

await test("the first enrollment on a device queues the user first, once, in order", async () => {
  const mNew = await mk(orgA, branchA1, "Tara", "Nair", "+919800000011");
  const face = await queue(ownerA, "enroll_face", "DEV-A1", mNew);
  const queued = await rows("select kind, status from biometric_device_commands where member_id = $1 order by device_cmd_id", [mNew]);
  assert.deepEqual(queued.map((r) => r.kind), ["upsert_user", "enroll_face"], "the user is created before the face is enrolled");
  const fingerprint = await queue(ownerA, "enroll_fingerprint", "DEV-A1", mNew, 0);
  const kinds = (await rows("select kind from biometric_device_commands where member_id = $1 order by device_cmd_id", [mNew])).map((r) => r.kind);
  assert.deepEqual(kinds, ["upsert_user", "enroll_face", "enroll_fingerprint"], "no second upsert while one is waiting");
  assert.ok(face && fingerprint);
  // The device works through them in order.
  const first = await claim("DEV-A1");
  assert.match(first.command, /^DATA UPDATE USERINFO PIN=/);
  await db.query("update biometric_device_commands set status = 'cancelled' where member_id = $1", [mNew]);
  await db.query("update biometric_enrollment_ids set face_status = 'none', fingerprint_status = 'none' where member_id = $1", [mNew]);
});

await test("a manually typed ID is enrolled directly: no user is created on the device for it", async () => {
  await db.query("insert into biometric_device_users(organization_id, integration_id, device_serial, enrollment_id) values ($1,$2,'DEV-A1','9001')", [orgA, intA]).catch(() => {});
  const before = await scalar("select count(*)::int from biometric_device_commands where member_id = $1", [mLegacy]);
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  await queue(ownerA, "enroll_face", "DEV-A1", mLegacy);
  const after = await rows("select kind from biometric_device_commands where member_id = $1 and status = 'queued'", [mLegacy]);
  assert.deepEqual(after.map((r) => r.kind), ["enroll_face"]);
  assert.ok(before >= 0);
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  await db.query("delete from biometric_device_users where enrollment_id = '9001'");
  await db.query("update biometric_enrollment_ids set face_status = 'none' where enrollment_id = '9001'");
});

await test("list_member_devices shows staff only their branch's devices, no serials, and nothing to trainers or other gyms", async () => {
  const owner = await as(ownerA, () => rows("select * from public.list_member_devices($1)", [m1]));
  assert.deepEqual(owner.map((r) => r.branch_name), ["Main", "Second"], "the member's own branch first");
  assert.equal(owner[0].same_branch, true);
  assert.equal(owner[1].same_branch, false);
  assert.ok(!("serial" in owner[0]), "serials are never returned");
  assert.match(owner[0].label, /^Device /, "unnamed devices get a short label from the end of the serial");
  const staff = await as(staffA1, () => rows("select * from public.list_member_devices($1)", [m1]));
  assert.deepEqual(staff.map((r) => r.branch_name), ["Main"]);
  assert.equal((await as(staffA2, () => rows("select * from public.list_member_devices($1)", [m1]))).length, 0, "another branch's staff cannot enroll this member");
  assert.equal((await as(trainerA, () => rows("select * from public.list_member_devices($1)", [m1]))).length, 0);
  assert.equal((await as(ownerB, () => rows("select * from public.list_member_devices($1)", [m1]))).length, 0);
  await db.query("update biometric_devices set last_seen_at = now(), label = 'Front door' where serial = 'DEV-A1'");
  const named = await as(ownerA, () => rows("select * from public.list_member_devices($1)", [m1]));
  assert.equal(named[0].label, "Front door");
  assert.equal(named[0].online, true);
  await db.query("update biometric_devices set status = 'disabled' where serial = 'DEV-A2'");
  assert.equal((await as(ownerA, () => rows("select * from public.list_member_devices($1)", [m1]))).length, 1, "disabled devices are not offered");
  await db.query("update biometric_devices set status = 'active' where serial = 'DEV-A2'");
});

// ── Delivery and results ──
await db.query("update biometric_device_commands set status = 'cancelled' where status = 'queued'");
await db.query("insert into biometric_device_users(organization_id, integration_id, device_serial, enrollment_id) values ($1, $2, 'DEV-A1', '1002')", [orgA, intA]);
await db.query("update biometric_enrollment_ids set face_status = 'none', fingerprint_status = 'none'");

await test("claim hands over one command at a time, in order, and marks it sent", async () => {
  assert.equal(await claim("DEV-A1"), null, "nothing queued");
  const first = await queue(ownerA, "upsert_user", "DEV-A1", m1);
  const second = await queue(ownerA, "enroll_face", "DEV-A1", m1);
  const got = await claim("dev-a1");
  assert.equal(got.id, first);
  assert.match(got.command, /^DATA UPDATE USERINFO PIN=1001\tName=Asha Rao\t/);
  assert.equal((await cmdOf(first)).status, "sent");
  assert.equal(await claim("DEV-A1"), null, "one outstanding command per device");
  assert.equal((await cmdOf(second)).status, "queued");
  assert.equal(await claim("DEV-A2"), null, "another device's queue is separate");

  const done = await complete("DEV-A1", got.device_cmd_id, 0, "ok");
  assert.deepEqual(done, { found: true, status: "succeeded", changed: true });
  assert.equal(await scalar("select count(*)::int from biometric_device_users where device_serial = 'DEV-A1' and enrollment_id = '1001'"), 1, "the device is now known to hold the user");

  const next = await claim("DEV-A1");
  assert.equal(next.id, second);
  assert.equal((await ledger("1001")).face_status, "awaiting_device");
  const finished = await complete("DEV-A1", next.device_cmd_id, 0);
  assert.equal(finished.status, "succeeded");
  const row = await ledger("1001");
  assert.equal(row.face_status, "enrolled");
  assert.ok(row.face_enrolled_at);
});

await test("a repeated or unknown result changes nothing", async () => {
  const id = (await rows("select device_cmd_id from biometric_device_commands where status = 'succeeded' order by created_at desc limit 1"))[0].device_cmd_id;
  assert.deepEqual(await complete("DEV-A1", id, 1, "late failure"), { found: true, status: "succeeded", changed: false });
  assert.equal((await ledger("1001")).face_status, "enrolled");
  assert.deepEqual(await complete("DEV-A1", 999999, 0), { found: false });
  assert.deepEqual(await complete("NOT-LINKED", id, 0), { found: false });
  assert.deepEqual(await complete("DEV-A2", id, 0), { found: false }, "another device cannot close this device's command");
});

await test("a failed enrollment is recorded as failed and keeps any earlier enrolled time", async () => {
  const id = await queue(ownerA, "enroll_face", "DEV-A1", m1);
  assert.equal((await ledger("1001")).face_status, "pending");
  const got = await claim("DEV-A1");
  assert.equal(got.id, id);
  const result = await complete("DEV-A1", got.device_cmd_id, -1, "no face detected");
  assert.equal(result.status, "failed");
  const row = await ledger("1001");
  assert.equal(row.face_status, "failed");
  assert.ok(row.face_enrolled_at, "the earlier success is still on record");
  assert.equal((await cmdOf(id)).result_detail, "no face detected");
});

await test("cancelling puts a re-enrollment back to enrolled and only works before the device has it", async () => {
  const id = await queue(ownerA, "enroll_face", "DEV-A1", m1);
  await as(ownerA, () => db.query("select public.cancel_biometric_command($1)", [id]));
  assert.equal((await cmdOf(id)).status, "cancelled");
  assert.equal((await ledger("1001")).face_status, "enrolled");
  const id2 = await queue(ownerA, "enroll_face", "DEV-A1", m1);
  await claim("DEV-A1");
  await assert.rejects(as(ownerA, () => db.query("select public.cancel_biometric_command($1)", [id2])), /has not picked up/);
  await assert.rejects(as(ownerB, () => db.query("select public.cancel_biometric_command($1)", [id2])), /not found/i);
  const sent = await cmdOf(id2);
  await complete("DEV-A1", sent.device_cmd_id, 0);
});

await test("an enrollment the device never finishes expires after 10 minutes and unblocks the queue", async () => {
  const stuck = await queue(ownerA, "enroll_fingerprint", "DEV-A1", m2, 0);
  const sentCmd = await claim("DEV-A1");
  assert.equal(sentCmd.id, stuck);
  const later = await queue(ownerA, "query_user", "DEV-A1", m2);
  assert.equal(await claim("DEV-A1"), null, "blocked behind the enrollment");
  await db.query("update biometric_device_commands set sent_at = now() - interval '11 minutes' where id = $1", [stuck]);
  const next = await claim("DEV-A1");
  assert.equal(next.id, later, "the queue moves on");
  assert.equal((await cmdOf(stuck)).status, "expired");
  assert.equal((await ledger("1002")).fingerprint_status, "failed");
  await complete("DEV-A1", next.device_cmd_id, 0);
});

await test("a command nobody collects expires after 24 hours and a pending enrollment reverts", async () => {
  const id = await queue(ownerA, "enroll_face", "DEV-A1", m2);
  await db.query("update biometric_device_commands set expires_at = now() - interval '1 minute' where id = $1", [id]);
  assert.equal(await claim("DEV-A1"), null);
  assert.equal((await cmdOf(id)).status, "expired");
  assert.equal((await ledger("1002")).face_status, "none");
});

await test("an inactive gym or device gets no commands, and a disabled device keeps its queue", async () => {
  const id = await queue(ownerA, "query_user", "DEV-A1", m1);
  await db.query("update biometric_integrations set is_enabled = false where id = $1", [intA]);
  assert.equal(await claim("DEV-A1"), null);
  await db.query("update biometric_integrations set is_enabled = true where id = $1", [intA]);
  await db.query("update biometric_devices set status = 'disabled' where serial = 'DEV-A1'");
  assert.equal(await claim("DEV-A1"), null);
  await db.query("update biometric_devices set status = 'active' where serial = 'DEV-A1'");
  assert.equal((await claim("DEV-A1")).id, id);
  assert.equal(await claim("NOT-LINKED"), null);
  await complete("DEV-A1", (await cmdOf(id)).device_cmd_id, 0);
  await assert.rejects(db.query("select public.claim_next_biometric_command('DEV-A1')"), /Not authorized/);
});

// ── Reading ──
await test("RLS: the owner reads everything; staff read only their branch's members; other gyms read nothing", async () => {
  const ownerIds = await as(ownerA, () => rows("select enrollment_id from biometric_enrollment_ids order by 1"));
  assert.ok(ownerIds.some((r) => r.enrollment_id === "3001"), "owner sees discovered IDs");
  assert.ok(ownerIds.some((r) => r.enrollment_id === "5000"), "owner sees staff IDs");

  const staff1 = await as(staffA1, () => rows("select enrollment_id, holder from biometric_enrollment_ids"));
  assert.ok(staff1.length > 0);
  assert.ok(staff1.every((r) => r.holder === "member"), "no staff or unassigned rows for staff");
  assert.ok(!staff1.some((r) => r.enrollment_id === "3001"));

  const staff2 = await as(staffA2, () => rows("select member_id from biometric_enrollment_ids"));
  assert.equal(staff2.length, 0, "branch A2's staff see no branch A1 member");

  assert.equal((await as(ownerB, () => rows("select * from biometric_enrollment_ids"))).length, 1, "gym B sees only its own single ID");
  assert.equal((await as(ownerB, () => rows("select * from biometric_device_commands"))).length, 0);

  const cmdsStaff = await as(staffA1, () => rows("select kind, member_id from biometric_device_commands"));
  assert.ok(cmdsStaff.every((r) => r.member_id !== null));
  assert.equal((await as(staffA1, () => rows("select * from biometric_device_users"))).length, 0, "device users are the owner's");
  assert.ok((await as(ownerA, () => rows("select * from biometric_device_users"))).length > 0);

  await db.query("update biometric_integrations set is_enabled = false where id = $1", [intA]);
  assert.equal((await as(ownerA, () => rows("select * from biometric_enrollment_ids"))).length, 0, "hidden while Smart Access is not active");
  await db.query("update biometric_integrations set is_enabled = true where id = $1", [intA]);
});

await test("queued commands are audited, status changes are not", async () => {
  await db.query("delete from audit_log");
  const id = await queue(ownerA, "query_user", "DEV-A1", m1);
  assert.equal(await scalar("select count(*)::int from audit_log where table_name = 'biometric_device_commands'"), 1);
  const got = await claim("DEV-A1");
  await complete("DEV-A1", got.device_cmd_id, 0);
  assert.equal(await scalar("select count(*)::int from audit_log where table_name = 'biometric_device_commands'"), 1);
  assert.equal((await cmdOf(id)).status, "succeeded");
});

// ── 0124: numbering starts at 1 ──
await test("0124: new gyms start at 1, old-default gyms move to 1, a deliberate floor is left alone, and numbers are plain", async () => {
  await db.query("update biometric_integrations set enrollment_id_floor = 1001 where id = $1", [intA]);
  await db.query("update biometric_integrations set enrollment_id_floor = 5000 where id = $1", [intB]);
  const combined = readFileSync("supabase/apply/0124_combined.sql", "utf8");
  await db.exec(combined);
  await db.exec(combined);
  assert.equal(await scalar("select enrollment_id_floor from biometric_integrations where id = $1", [intA]), 1);
  assert.equal(await scalar("select enrollment_id_floor from biometric_integrations where id = $1", [intB]), 5000, "a floor someone chose is not touched");
  assert.equal(await scalar("select column_default from information_schema.columns where table_name = 'biometric_integrations' and column_name = 'enrollment_id_floor'"), "1");
  const first = await mk(orgA, branchA1, "Zed", "One", "+919800000041");
  const second = await mk(orgA, branchA1, "Zed", "Two", "+919800000042");
  const a = await allocate(ownerA, first, "DEV-A1");
  const b = await allocate(ownerA, second, "DEV-A1");
  assert.deepEqual([a.enrollment_id, b.enrollment_id], ["1", "2"], "plain 1, 2 — not 0001");
  const m = await mk(orgA, branchA1, "Zed", "Three", "+919800000043");
  await db.query("insert into biometric_enrollment_ids(organization_id, integration_id, enrollment_id, source) values ($1,$2,'3','discovered')", [orgA, intA]);
  assert.equal((await allocate(ownerA, m)).enrollment_id, "4", "an ID already on the device is skipped, never reused");
  const verify = readFileSync("supabase/apply/0124_verify.sql", "utf8");
  assert.deepEqual((await db.query(verify)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), []);
});

// ── 0125: the device decides the ID ──
let deviceDecides;
await test("0125: queueing never allocates; a member with no linked ID is told to add them on the device", async () => {
  const combined = readFileSync("supabase/apply/0125_combined.sql", "utf8");
  await db.exec(combined);
  await db.exec(combined);
  deviceDecides = await mk(orgA, branchA1, "Dev", "Decides", "+919800000051");
  await assert.rejects(queue(ownerA, "enroll_face", "DEV-A1", deviceDecides), /no device ID yet/);
  await assert.rejects(queue(ownerA, "enroll_fingerprint", "DEV-A1", deviceDecides), /no device ID yet/);
  await assert.rejects(queue(staffA1, "upsert_user", "DEV-A1", deviceDecides), /no device ID yet/);
  assert.equal(await scalar("select count(*)::int from member_biometric_enrollments where member_id = $1", [deviceDecides]), 0, "nothing was allocated");
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where member_id = $1", [deviceDecides]), 0, "nothing was queued");
});

await test("0125: once linked to the ID the device gave them, face and fingerprint enrollment work and no user is ever created for them", async () => {
  await asService(() => scalar("select public.biometric_note_device_ids('DEV-A1', array['4101'])"));
  await as(ownerA, () => db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'4101')", [orgA, deviceDecides, intA]));
  const id = await queue(ownerA, "enroll_face", "DEV-A1", deviceDecides);
  const cmd = await cmdOf(id);
  assert.equal(cmd.enrollment_id, "4101");
  assert.match(cmd.command_text, /PIN=4101/);
  assert.equal((await ledger("4101")).face_status, "pending");
  await queue(staffA1, "enroll_fingerprint", "DEV-A1", deviceDecides, 0);
  await assert.rejects(queue(ownerA, "upsert_user", "DEV-A1", deviceDecides), /already exists on the device/);
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where member_id = $1 and kind = 'upsert_user'", [deviceDecides]), 0);
  assert.equal(await scalar("select source from biometric_enrollment_ids where integration_id = $1 and enrollment_id = '4101'", [intA]), "discovered", "the device's ID, not one MyFitDesk made");
});

await test("0125: the candidate list shows unclaimed IDs to the owner and to staff of the branch, never to trainers, other branches or other gyms", async () => {
  await asService(() => scalar("select public.biometric_note_device_ids('DEV-A1', array['4102'])"));
  await asService(() => scalar("select public.biometric_note_device_ids('DEV-A2', array['4201'])"));
  const subject = await mk(orgA, branchA1, "Cand", "Idate", "+919800000052");
  const ids = (user, member = subject) => as(user, () => rows("select * from public.list_device_id_candidates($1)", [member])).then((r) => r.map((x) => x.enrollment_id));
  const owner = await ids(ownerA);
  assert.ok(owner.includes("4102") && owner.includes("4201"), "the owner sees every device's IDs");
  assert.ok(!owner.includes("4101"), "an ID that is linked is not a candidate");
  assert.ok(!owner.includes("1001"), "an ID held by a member is not a candidate");
  const staff = await ids(staffA1);
  assert.ok(staff.includes("4102"), "staff see their branch's device");
  assert.ok(!staff.includes("4201"), "staff do not see another branch's device");
  assert.deepEqual(await ids(trainerA), [], "trainers see nothing");
  assert.deepEqual(await ids(ownerB), [], "another gym sees nothing");
  assert.deepEqual(await ids(staffA2), [], "staff of another branch cannot use this member");
  const row = (await as(ownerA, () => rows("select * from public.list_device_id_candidates($1)", [subject])))[0];
  assert.deepEqual(Object.keys(row), ["enrollment_id", "first_seen_at", "face_enrolled"], "no serial number leaves the function");
  const gone = await mk(orgA, branchA1, "Gone", "Soon", "+919800000053");
  await db.query("update members set deleted_at = now() where id = $1", [gone]);
  assert.deepEqual(await ids(ownerA, gone), []);
  await db.query("update biometric_integrations set is_enabled = false where id = $1", [intA]);
  assert.deepEqual(await ids(ownerA), [], "an inactive gym sees nothing");
  await db.query("update biometric_integrations set is_enabled = true where id = $1", [intA]);
});

await test("0125 verify script: every check passes, and reports FAIL (not an error) before the migration", async () => {
  const sql = readFileSync("supabase/apply/0125_verify.sql", "utf8");
  assert.deepEqual((await db.query(sql)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), []);
  const fresh = new PGlite();
  await fresh.exec("create schema app; create table public.dummy(id int);");
  const result = (await fresh.query(sql)).rows;
  assert.ok(result.length >= 4 && result.every((r) => r.result === "FAIL"));
});

// ── 0126: enroll from MyFitDesk, after the device's users were read ──
const noteIds = (serial, pins, source = null) =>
  asService(() => (source ? scalar("select public.biometric_note_device_ids($1, $2::text[], $3)", [serial, pins, source]) : scalar("select public.biometric_note_device_ids($1, $2::text[])", [serial, pins])));
const lowestFree = () =>
  scalar("select min(n)::text from generate_series(1, 20000) n where not exists (select 1 from biometric_enrollment_ids x where x.integration_id = $1 and x.enrollment_number = n)", [intA]);
let freshMember;

await test("0126: apply twice, and until a device's users have been read a member with no ID is told to wait, with nothing allocated", async () => {
  const combined = readFileSync("supabase/apply/0126_combined.sql", "utf8");
  await db.exec(combined);
  await db.exec(combined);
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  freshMember = await mk(orgA, branchA1, "Read", "First", "+919800000061");
  await assert.rejects(queue(ownerA, "enroll_face", "DEV-A1", freshMember), /reading the users on this device/);
  assert.equal(await scalar("select users_synced_at is null from biometric_devices where serial = 'DEV-A1'"), true);
  assert.equal(await scalar("select count(*)::int from member_biometric_enrollments where member_id = $1", [freshMember]), 0, "nothing was allocated");
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where member_id = $1", [freshMember]), 0);
  const error = await queue(ownerA, "enroll_face", "DEV-A1", freshMember).catch((e) => e);
  assert.equal(error.code, "55000", "a distinct code, so the app can queue the read");
});

await test("0126: reading a device's users is read-only, one at a time, for owner and the branch's staff, and plain text", async () => {
  const id = await queue(ownerA, "sync_users", "DEV-A1");
  assert.equal((await cmdOf(id)).command_text, "DATA QUERY USERINFO");
  assert.equal((await cmdOf(id)).member_id, null);
  await assert.rejects(queue(staffA1, "sync_users", "DEV-A1"), /already waiting/, "one outstanding read at a time");
  await db.query("update biometric_device_commands set status = 'cancelled' where id = $1", [id]);
  await queue(staffA1, "sync_users", "DEV-A1");
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  await assert.rejects(queue(trainerA, "sync_users", "DEV-A1"), /cannot send commands/);
  await assert.rejects(queue(staffA2, "sync_users", "DEV-A1"), /cannot send commands/, "another branch's device");
  await assert.rejects(queue(ownerB, "sync_users", "DEV-A1"), /cannot send commands/);
});

await test("0126: the user list from the device is recorded as synced, per device, and the read only counts once it completes successfully", async () => {
  const id = await queue(ownerA, "sync_users", "DEV-A1");
  const got = await claim("DEV-A1");
  assert.equal(got.id, id);
  assert.equal(got.command, "DATA QUERY USERINFO");
  const unknownBefore = await scalar("select count(*)::int from unnest(array['1','2','3','5','6']) p where not exists (select 1 from biometric_enrollment_ids x where x.integration_id = $1 and x.enrollment_id = p)", [intA]);
  assert.equal(await noteIds("DEV-A1", ["1", "2", "3", "5", "6"], "synced"), unknownBefore, "only IDs new to the ledger are added");
  assert.equal((await ledger("5")).source, "synced");
  assert.equal(await scalar("select count(*)::int from biometric_device_users where device_serial = 'DEV-A1' and enrollment_id in ('1','2','3','5','6')"), 5, "the device is recorded as holding all of them");
  await complete("DEV-A1", (await cmdOf(id)).device_cmd_id, 1);
  assert.equal(await scalar("select users_synced_at is null from biometric_devices where serial = 'DEV-A1'"), true, "a failed read does not count");
  const again = await queue(ownerA, "sync_users", "DEV-A1");
  await claim("DEV-A1");
  await complete("DEV-A1", (await cmdOf(again)).device_cmd_id, 0);
  assert.equal(await scalar("select users_synced_at is not null from biometric_devices where serial = 'DEV-A1'"), true);
  assert.equal(await scalar("select users_synced_at is null from biometric_devices where serial = 'DEV-A2'"), true, "another device is untouched");
  await assert.rejects(noteIds("DEV-A1", ["9"], "bogus"), /Unknown source/);
});

await test("0126: after the read, a member with no ID gets the lowest number nobody on the device holds, and the user is created before the face", async () => {
  const before = await lowestFree();
  assert.ok(!["1", "2", "3", "5", "6"].includes(before), "the numbers read from the device are never handed out");
  const faceId = await queue(ownerA, "enroll_face", "DEV-A1", freshMember);
  const mapped = await scalar("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [freshMember]);
  assert.equal(mapped, before, "the lowest free number, the one the device would pick itself");
  assert.equal((await ledger(mapped)).source, "allocated");
  const queued = await rows("select kind, enrollment_id from biometric_device_commands where member_id = $1 and status = 'queued' order by device_cmd_id", [freshMember]);
  assert.deepEqual(queued.map((r) => r.kind), ["upsert_user", "enroll_face"], "the user is created first, then the face");
  assert.ok(queued.every((r) => r.enrollment_id === mapped));
  assert.equal((await cmdOf(faceId)).command_text.includes("PIN=" + mapped), true);
});

await test("0126: a number read from the device is never allocated, even one that is the lowest gap, and staff of the branch can enroll too", async () => {
  await noteIds("DEV-A1", [await lowestFree()], "synced");
  const gap = await lowestFree();
  const next = await mk(orgA, branchA1, "Gap", "Filler", "+919800000062");
  await queue(staffA1, "enroll_fingerprint", "DEV-A1", next, 0);
  assert.equal(await scalar("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [next]), gap);
  await db.query("update biometric_devices set users_synced_at = null where serial = 'DEV-A2'");
  const other = await mk(orgA, branchA2, "Other", "Branch", "+919800000063");
  await assert.rejects(queue(staffA2, "enroll_face", "DEV-A2", other), /reading the users on this device/, "each device must be read for itself");
});

await test("0126: only numbers that turned up on their own are offered as 'added on the device', not the list read from it", async () => {
  await noteIds("DEV-A1", ["4301"]);
  await noteIds("DEV-A1", ["4302"], "synced");
  const subject = await mk(orgA, branchA1, "Cand", "Source", "+919800000064");
  const ids = (await as(ownerA, () => rows("select enrollment_id from public.list_device_id_candidates($1)", [subject]))).map((r) => r.enrollment_id);
  assert.ok(ids.includes("4301"), "a number the device reported by itself");
  assert.ok(!ids.includes("4302"), "a number that was just part of the read list");
  assert.ok(!ids.includes("5"), "the earlier synced numbers are not offered");
});

await test("0126 verify script: every check passes, and reports FAIL (not an error) before the migration", async () => {
  const sql = readFileSync("supabase/apply/0126_verify.sql", "utf8");
  assert.deepEqual((await db.query(sql)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), []);
  const fresh = new PGlite();
  await fresh.exec("create schema app; create table public.dummy(id int);");
  const result = (await fresh.query(sql)).rows;
  assert.ok(result.length >= 8 && result.every((r) => r.result === "FAIL"));
  const older = readFileSync("supabase/apply/0125_verify.sql", "utf8");
  assert.deepEqual((await db.query(older)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), [], "the 0125 verify still passes once 0126 is on");
});

// ── 0127: read a device's users in the background ──
await test("0127: opening a member's page asks for a read only when one is needed, and only for people allowed to enroll", async () => {
  const combined = readFileSync("supabase/apply/0127_combined.sql", "utf8");
  await db.exec(combined);
  await db.exec(combined);
  const prepare = (user, serial) => idOf(serial).then((device) => as(user, () => scalar("select public.prepare_device_for_enrollment($1)", [device])));
  const outstanding = () => scalar("select count(*)::int from biometric_device_commands where device_serial = 'DEV-A1' and kind = 'sync_users' and status in ('queued', 'sent')");
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");

  await db.query("update biometric_devices set users_synced_at = now() - interval '2 hours' where serial = 'DEV-A1'");
  assert.equal(await prepare(ownerA, "DEV-A1"), false, "read recently: nothing to do");
  assert.equal(await outstanding(), 0);

  await db.query("update biometric_devices set users_synced_at = now() - interval '13 hours' where serial = 'DEV-A1'");
  assert.equal(await prepare(staffA1, "DEV-A1"), true, "stale: staff of the branch queue a read");
  assert.equal(await outstanding(), 1);
  assert.equal(await scalar("select command_text from biometric_device_commands where device_serial = 'DEV-A1' and kind = 'sync_users' and status = 'queued'"), "DATA QUERY USERINFO");
  assert.equal(await prepare(ownerA, "DEV-A1"), false, "one read at a time");
  assert.equal(await outstanding(), 1);
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");

  await db.query("update biometric_devices set users_synced_at = null where serial = 'DEV-A1'");
  assert.equal(await prepare(ownerA, "DEV-A1"), true, "never read: queue one");
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");

  assert.equal(await prepare(trainerA, "DEV-A1"), false, "trainers cannot");
  assert.equal(await prepare(staffA2, "DEV-A1"), false, "staff of another branch cannot");
  assert.equal(await prepare(ownerB, "DEV-A1"), false, "another gym cannot");
  assert.equal(await prepare(ownerA, "NOT-A-DEVICE"), false, "an unknown device is a quiet no");
  assert.equal(await outstanding(), 0, "none of those queued anything");
  await db.query("update biometric_devices set users_synced_at = now() where serial = 'DEV-A1'");
});

await test("0127 verify script: every check passes, and reports FAIL (not an error) before the migration", async () => {
  const sql = readFileSync("supabase/apply/0127_verify.sql", "utf8");
  assert.deepEqual((await db.query(sql)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), []);
  const fresh = new PGlite();
  await fresh.exec("create schema app; create table public.dummy(id int);");
  const result = (await fresh.query(sql)).rows;
  assert.ok(result.length >= 4 && result.every((r) => r.result === "FAIL"));
});

// ── 0128: the database tells the relay's front desk about queued commands ──
await test("0128: a queued command posts its serial and nothing else to the relay; nothing breaks without the secrets or the transport", async () => {
  // Stand-ins for the two Supabase pieces the trigger uses.
  await db.exec(`
    create schema if not exists vault;
    create table if not exists vault.decrypted_secrets (name text primary key, decrypted_secret text);
    create schema if not exists net;
    create table if not exists public.test_net_calls (url text, body jsonb, headers jsonb);
    create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
      returns bigint language plpgsql as $f$ begin insert into public.test_net_calls values (url, body, headers); return 1; end $f$;
  `);
  const combined = readFileSync("supabase/apply/0128_combined.sql", "utf8");
  await db.exec(combined);
  await db.exec(combined);
  const calls = () => rows("select * from public.test_net_calls");
  const clearQueue = () => db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  await clearQueue();
  await db.query("delete from public.test_net_calls");

  // No secrets: the command is queued and nothing is sent.
  await db.query("update biometric_devices set users_synced_at = now() where serial = 'DEV-A1'");
  const first = await queue(ownerA, "sync_users", "DEV-A1");
  assert.ok(first);
  assert.equal((await calls()).length, 0, "no secrets, no call");
  await clearQueue();

  // With the secrets: one POST with the serial, the secret in a header, nothing else in the body.
  await db.query("insert into vault.decrypted_secrets values ('essl_desk_url', 'https://push.example.test/'), ('essl_desk_secret', 'shh-secret')");
  const second = await queue(ownerA, "sync_users", "DEV-A1");
  const sent = await calls();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://push.example.test/_desk/signal");
  assert.deepEqual(sent[0].body, { serial: "DEV-A1" });
  assert.equal(sent[0].headers["x-desk-secret"], "shh-secret");
  assert.equal((await cmdOf(second)).status, "queued");
  await clearQueue();

  // A status change or a cancel is not a new command: no signal.
  await db.query("delete from public.test_net_calls");
  await db.query("update biometric_device_commands set status = 'expired' where id = $1", [second]);
  assert.equal((await calls()).length, 0, "only an insert of a queued command signals");

  // A transport that blows up never stops the command from being queued, and the error is not recorded.
  await db.exec("create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language plpgsql as $f$ begin raise exception 'boom shh-secret'; end $f$;");
  const third = await queue(ownerA, "sync_users", "DEV-A1");
  assert.equal((await cmdOf(third)).status, "queued");
  await clearQueue();

  // The signal is for the app's own functions only.
  assert.equal(await scalar("select has_function_privilege('authenticated', 'app.signal_device_desk()', 'execute')"), false);
  assert.equal(await scalar("select has_function_privilege('anon', 'app.signal_device_desk()', 'execute')"), false);
});

await test("0128 verify script: the code checks pass, and reports FAIL (not an error) before the migration", async () => {
  const sql = readFileSync("supabase/apply/0128_verify.sql", "utf8");
  const failing = (await db.query(sql)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name);
  assert.deepEqual(failing, ["the pg_net extension is installed"], "only the real-Supabase pieces the test database lacks");
  const fresh = new PGlite();
  await fresh.exec("create schema app; create schema vault; create table vault.decrypted_secrets(name text, decrypted_secret text); create table public.dummy(id int);");
  const result = (await fresh.query(sql)).rows;
  assert.ok(result.length >= 7 && result.every((r) => r.result === "FAIL"));
});

await test("0128 roll-back: removes the signal and nothing else, can run twice, and the migration can go back on", async () => {
  const rollback = readFileSync("supabase/apply/0128_rollback.sql", "utf8");
  const signals = () => scalar("select count(*)::int from pg_trigger where tgname = 'signal_device_desk' and not tgisinternal");
  assert.equal(await signals(), 1, "applied before the roll-back");
  const queuedBefore = await scalar("select count(*)::int from biometric_device_commands");
  const results = await db.exec(rollback);
  const check = results[results.length - 1].rows;
  assert.deepEqual(check.map((r) => r.state), ["removed", "removed"]);
  await db.exec(rollback);
  assert.equal(await signals(), 0);
  assert.equal(await scalar("select to_regprocedure('app.signal_device_desk()') is null"), true);
  assert.equal(await scalar("select count(*)::int from biometric_device_commands"), queuedBefore, "no command was touched");
  // Queueing still works without the signal.
  await db.query("update biometric_devices set users_synced_at = now() where serial = 'DEV-A1'");
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  assert.ok(await queue(ownerA, "sync_users", "DEV-A1"));
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  // And it goes back on.
  await db.exec(readFileSync("supabase/apply/0128_combined.sql", "utf8"));
  assert.equal(await signals(), 1);
});

// ── Paste-ready scripts ──
await test("the paste-ready combined script re-applies cleanly and keeps data", async () => {
  const before = await scalar("select count(*)::int from biometric_enrollment_ids");
  const combined = readFileSync("supabase/apply/0122_combined.sql", "utf8");
  await db.exec(combined);
  await db.exec(combined);
  // Re-running an older script puts its version of the shared functions back; the newer ones go on top again.
  await db.exec(readFileSync("supabase/apply/0125_combined.sql", "utf8"));
  await db.exec(readFileSync("supabase/apply/0126_combined.sql", "utf8"));
  await db.exec(readFileSync("supabase/apply/0127_combined.sql", "utf8"));
  await db.exec(readFileSync("supabase/apply/0128_combined.sql", "utf8"));
  assert.equal(await scalar("select count(*)::int from biometric_enrollment_ids"), before);
  assert.equal(await scalar("select count(*)::int from pg_policies where tablename = 'biometric_enrollment_ids'"), 1);
});

// ── 0129: a failed re-enroll keeps what was already enrolled ──
await test("0129: rows a failed attempt already overwrote are put back, and the verify script says so", async () => {
  const verify = readFileSync("supabase/apply/0129_verify.sql", "utf8");
  await db.query("update biometric_enrollment_ids set face_status = 'failed', face_enrolled_at = '2026-10-01T05:00:00Z' where integration_id = $1 and enrollment_id = '9001'", [intA]);
  const before = (await db.query(verify)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name);
  assert.ok(before.length >= 3, "columns, setter and leftover data all fail before the migration");
  await db.exec(readFileSync("supabase/apply/0129_combined.sql", "utf8"));
  const row = await ledger("9001");
  assert.equal(row.face_status, "enrolled");
  assert.ok(row.face_retry_failed_at, "the failure is remembered");
  assert.equal(new Date(row.face_enrolled_at).toISOString(), "2026-10-01T05:00:00.000Z", "the enrollment date is untouched");
  const after = (await db.query(verify)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name);
  assert.deepEqual(after, []);
  await db.exec(readFileSync("supabase/apply/0129_combined.sql", "utf8")); // idempotent
});

await test("0129: failing after a success keeps it enrolled; failing a credential never enrolled still fails; a new attempt or a success clears the note", async () => {
  const set = (credential, status, stamp = false) =>
    db.query("select app.biometric_set_credential($1, '9001', $2, $3, $4)", [intA, credential, status, stamp]);
  await db.query("update biometric_enrollment_ids set face_status = 'none', face_enrolled_at = null, face_retry_failed_at = null, fingerprint_status = 'none', fingerprint_enrolled_at = null, fingerprint_retry_failed_at = null where integration_id = $1 and enrollment_id = '9001'", [intA]);

  // Never enrolled: failure is a failure, with no "retry" note.
  await set("fingerprint", "pending");
  await set("fingerprint", "awaiting_device");
  await set("fingerprint", "failed");
  let row = await ledger("9001");
  assert.equal(row.fingerprint_status, "failed");
  assert.equal(row.fingerprint_retry_failed_at, null);

  // Enrolled, then re-enrolled and the device failed.
  await set("face", "enrolled", true);
  const enrolledAt = (await ledger("9001")).face_enrolled_at;
  await set("face", "pending");
  await set("face", "awaiting_device");
  await set("face", "failed");
  row = await ledger("9001");
  assert.equal(row.face_status, "enrolled", "the stored face is still there");
  assert.ok(row.face_retry_failed_at);
  assert.equal(new Date(row.face_enrolled_at).getTime(), new Date(enrolledAt).getTime());
  assert.equal(row.fingerprint_status, "failed", "the other credential is untouched");

  // The device never answered (stale command) behaves the same way.
  await set("face", "failed");
  assert.equal((await ledger("9001")).face_status, "enrolled");

  // A new attempt clears the note; a success clears it and restamps.
  await set("face", "pending");
  row = await ledger("9001");
  assert.equal(row.face_status, "pending");
  assert.equal(row.face_retry_failed_at, null);
  await set("face", "failed");
  await set("face", "enrolled", true);
  row = await ledger("9001");
  assert.equal(row.face_status, "enrolled");
  assert.equal(row.face_retry_failed_at, null);
});

await test("0129: the whole path through the device: a failed re-enroll command leaves the member enrolled", async () => {
  const device = await idOf("DEV-A1");
  assert.ok(device, "the fixture has DEV-A1");
  await db.query("update biometric_enrollment_ids set face_status = 'enrolled', face_enrolled_at = now(), face_retry_failed_at = null where integration_id = $1 and enrollment_id = '9001'", [intA]);
  await queue(ownerA, "enroll_face", "DEV-A1", mLegacy);
  assert.equal((await ledger("9001")).face_status, "pending");
  const sent = await claim("DEV-A1");
  assert.ok(sent, "the device picks the command up");
  assert.equal((await ledger("9001")).face_status, "awaiting_device");
  const cmdId = await scalar("select device_cmd_id from biometric_device_commands where enrollment_id = '9001' and status = 'sent' order by created_at desc limit 1");
  await complete("DEV-A1", cmdId, -1, "Face capture failed");
  const row = await ledger("9001");
  assert.equal(row.face_status, "enrolled", "a failure does not remove the stored face");
  assert.ok(row.face_retry_failed_at);
});

// ── 0130: archiving a member removes them from the device ──
const combined130 = readFileSync("supabase/apply/0130_combined.sql", "utf8");
const verify130 = readFileSync("supabase/apply/0130_verify.sql", "utf8");
await db.query("insert into biometric_devices(serial, organization_id, integration_id, branch_id) values ('DEV-A3', $1, $2, $3), ('DEV-A4', $1, $2, $4)", [orgA, intA, branchA1, branchA2]);

let phoneSeq = 0;
/** A member of gym A / branch 1 who holds an ID, with a face, a fingerprint and a card, on the given devices. */
const heldMember = async (pin, serials, { enrolled = true } = {}) => {
  const id = await mk(orgA, branchA1, `Held${pin}`, "Test", `+9198100${String(++phoneSeq).padStart(5, "0")}`);
  await db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,$4)", [orgA, id, intA, pin]);
  for (const serial of serials) {
    await db.query("insert into biometric_device_users(organization_id, integration_id, device_serial, enrollment_id) values ($1,$2,$3,$4)", [orgA, intA, serial, pin]);
  }
  if (enrolled) {
    await db.query(`update biometric_enrollment_ids set face_status = 'enrolled', face_enrolled_at = now(), fingerprint_status = 'enrolled',
      fingerprint_enrolled_at = now(), card_status = 'enrolled', card_enrolled_at = now() where integration_id = $1 and enrollment_id = $2`, [intA, pin]);
  }
  return id;
};
const archive = (id) => db.query("update members set deleted_at = now() where id = $1", [id]);
const restore = (id) => db.query("update members set deleted_at = null where id = $1", [id]);
const deletes = (memberId) => rows("select * from biometric_device_commands where member_id = $1 and kind = 'delete_user' order by device_serial, created_at", [memberId]);
const holders = (pin) => rows("select device_serial from biometric_device_users where integration_id = $1 and enrollment_id = $2 order by device_serial", [intA, pin]).then((r) => r.map((x) => x.device_serial));

await test("0130: before it lands the verify script reports FAIL, after it every check passes, and it applies twice", async () => {
  const before = (await db.query(verify130)).rows.filter((r) => r.result !== "PASS");
  assert.ok(before.length >= 4, "the kind, the text, the trigger and the retry are all missing");
  await db.exec(combined130);
  await db.exec(combined130);
  await db.exec(readFileSync("supabase/migrations/0130_remove_archived_members_from_the_device.sql", "utf8"));
  assert.deepEqual((await db.query(verify130)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), []);
  assert.equal(await scalar("select count(*)::int from pg_trigger where tgname = 'biometric_member_archive_sync' and not tgisinternal"), 1);
});

await test("0130: archiving queues one exact delete for each device that holds the ID, and nothing for the others", async () => {
  const x = await heldMember("7001", ["DEV-A3", "DEV-A4"]);
  await archive(x);
  const got = await deletes(x);
  assert.deepEqual(got.map((c) => c.device_serial), ["DEV-A3", "DEV-A4"]);
  for (const c of got) {
    assert.equal(c.command_text, "DATA DELETE USERINFO PIN=7001");
    assert.equal(c.status, "queued");
    assert.equal(c.enrollment_id, "7001");
    assert.equal(c.organization_id, orgA);
    const days = (new Date(c.expires_at) - new Date(c.created_at)) / 86_400_000;
    assert.ok(days > 29.9 && days < 30.1, "a delete waits 30 days, not the usual 24 hours");
  }
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where kind = 'delete_user' and device_serial in ('DEV-A1', 'DEV-A2', 'DEV-B1')"), 0);
  const ledgerRow = await ledger("7001");
  assert.equal(ledgerRow.face_status, "enrolled", "nothing changes until the device confirms");
  assert.deepEqual(await holders("7001"), ["DEV-A3", "DEV-A4"]);
  await archive(x); // already archived: touching it again queues nothing more
  assert.equal((await deletes(x)).length, 2);
});

await test("0130: a confirmed delete forgets the device, and once no device holds the ID the biometrics are cleared but the ID stays with the member", async () => {
  const x = (await rows("select member_id from biometric_enrollment_ids where integration_id = $1 and enrollment_id = '7001'", [intA]))[0].member_id;
  const first = await claim("DEV-A3");
  assert.equal(first.command, "DATA DELETE USERINFO PIN=7001");
  assert.equal((await complete("DEV-A3", first.device_cmd_id, 0)).status, "succeeded");
  assert.deepEqual(await holders("7001"), ["DEV-A4"]);
  assert.equal((await ledger("7001")).face_status, "enrolled", "another device still holds the face");
  const second = await claim("DEV-A4");
  await complete("DEV-A4", second.device_cmd_id, 0);
  assert.deepEqual(await holders("7001"), []);
  const row = await ledger("7001");
  for (const credential of ["face", "fingerprint", "card"]) {
    assert.equal(row[`${credential}_status`], "none", credential);
    assert.equal(row[`${credential}_enrolled_at`], null, credential);
  }
  assert.equal(row.holder, "member");
  assert.equal(row.member_id, x, "the ID stays with the member, so history keeps its owner and the number is never reused");
  assert.equal(await scalar("select count(*)::int from member_biometric_enrollments where member_id = $1", [x]), 1);
  assert.deepEqual((await deletes(x)).map((c) => c.status), ["succeeded", "succeeded"]);
});

await test("0130: a restored member needs enrolling again, exactly like a new one", async () => {
  const x = (await rows("select member_id from biometric_enrollment_ids where integration_id = $1 and enrollment_id = '7001'", [intA]))[0].member_id;
  await restore(x);
  const faceId = await queue(ownerA, "enroll_face", "DEV-A3", x);
  const cmd = await cmdOf(faceId);
  assert.equal(cmd.enrollment_id, "7001", "same ID as before");
  assert.equal((await ledger("7001")).face_status, "pending");
  await as(ownerA, () => db.query("select public.cancel_biometric_command($1)", [faceId]));
});

await test("0130: a delete the device refuses is recorded as failed and nothing is forgotten", async () => {
  const x = await heldMember("7002", ["DEV-A3"]);
  await archive(x);
  const got = await claim("DEV-A3");
  assert.equal(got.command, "DATA DELETE USERINFO PIN=7002");
  assert.equal((await complete("DEV-A3", got.device_cmd_id, -1004, "unknown")).status, "failed");
  assert.deepEqual(await holders("7002"), ["DEV-A3"], "the device may still hold them");
  assert.equal((await ledger("7002")).face_status, "enrolled");
  assert.equal((await deletes(x))[0].result_code, -1004);
});

await test("0130: a delete the device took but never answered is asked again, up to 5 times, then it expires", async () => {
  const x = await heldMember("7003", ["DEV-A3"]);
  await archive(x);
  const id = (await deletes(x))[0].id;
  const age = () => db.query("update biometric_device_commands set sent_at = now() - interval '3 minutes' where id = $1", [id]);
  for (let attempt = 1; attempt <= 5; attempt++) {
    const got = await claim("DEV-A3");
    assert.equal(got.id, id, `attempt ${attempt} hands the same delete over`);
    assert.equal((await cmdOf(id)).attempts, attempt);
    await age();
  }
  assert.equal(await claim("DEV-A3"), null);
  assert.equal((await cmdOf(id)).status, "expired", "after 5 attempts it stops");
  assert.deepEqual(await holders("7003"), ["DEV-A3"]);
});

await test("0130: a member restored before the device collects the delete keeps their place; one already collected is left to finish", async () => {
  const x = await heldMember("7004", ["DEV-A3", "DEV-A4"]);
  await archive(x);
  const queued = await deletes(x);
  assert.equal(queued.length, 2);
  const taken = await claim("DEV-A3"); // DEV-A3's delete is now with the device
  assert.equal(taken.command, "DATA DELETE USERINFO PIN=7004");
  await restore(x);
  const after = await deletes(x);
  assert.deepEqual(after.map((c) => [c.device_serial, c.status]), [["DEV-A3", "sent"], ["DEV-A4", "cancelled"]]);
  await complete("DEV-A3", taken.device_cmd_id, 0);
  // Archiving again queues a fresh delete for the device still holding the ID: a cancelled one never blocks it.
  await archive(x);
  const again = await deletes(x);
  assert.equal(again.filter((c) => c.status === "queued").length, 1);
  assert.deepEqual(await holders("7004"), ["DEV-A4"]);
});

await test("0130: archiving cancels an enrollment still waiting for the device and puts the credential back", async () => {
  const x = await heldMember("7005", ["DEV-A3"]);
  const faceId = await queue(ownerA, "enroll_face", "DEV-A3", x);
  assert.equal((await ledger("7005")).face_status, "pending");
  await archive(x);
  assert.equal((await cmdOf(faceId)).status, "cancelled");
  assert.equal((await ledger("7005")).face_status, "enrolled", "back to what it was");
  assert.equal((await deletes(x)).length, 1);
});

await test("0130: with no device known to hold the ID, the active devices of the member's branch get the delete, and no other branch or gym", async () => {
  const x = await heldMember("7006", []);
  await archive(x);
  const wanted = (await rows("select serial from biometric_devices where integration_id = $1 and branch_id = $2 and status = 'active' order by serial", [intA, branchA1])).map((r) => r.serial);
  assert.ok(wanted.length >= 2);
  assert.deepEqual((await deletes(x)).map((c) => c.device_serial), wanted);
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where member_id = $1 and device_serial in ('DEV-A2', 'DEV-A4', 'DEV-B1')", [x]), 0);
});

await test("0130: nothing is queued for an ID the member does not hold, a member with no ID, a staff ID, or a gym whose Smart Access is off", async () => {
  // The ledger says the ID is no longer theirs.
  const moved = await heldMember("7007", ["DEV-A3"]);
  await db.query("update biometric_enrollment_ids set holder = 'unassigned', member_id = null where integration_id = $1 and enrollment_id = '7007'", [intA]);
  await archive(moved);
  assert.equal((await deletes(moved)).length, 0);

  // A member who never had an ID.
  const bare = await mk(orgA, branchA1, "No", "Id", "+919810099999");
  await archive(bare);
  assert.equal((await deletes(bare)).length, 0);

  // A staff member's ID is never touched, even though the archived member's row shares the gym.
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where kind = 'delete_user' and enrollment_id = '5000'"), 0);

  // Smart Access switched off for the gym: there is no device to talk to.
  const off = await heldMember("7008", ["DEV-A3"]);
  await db.query("update biometric_integrations set is_enabled = false where id = $1", [intA]);
  try { await archive(off); } finally { await db.query("update biometric_integrations set is_enabled = true where id = $1", [intA]); }
  assert.equal((await deletes(off)).length, 0);
});

await test("0130: a fault on the device side can never stop a member being archived or restored", async () => {
  const x = await heldMember("7009", ["DEV-A3"]);
  await db.exec("begin");
  try {
    await db.exec("alter table biometric_device_commands rename to biometric_device_commands_gone");
    await archive(x); // the trigger cannot find its table, warns, and lets the archive through
    assert.notEqual(await scalar("select deleted_at from members where id = $1", [x]), null);
    await restore(x);
    assert.equal(await scalar("select deleted_at from members where id = $1", [x]), null);
  } finally {
    await db.exec("rollback");
  }
});

await test("0130: a signed-in user still cannot queue a delete, and the other kinds are unchanged", async () => {
  const x = await heldMember("7010", ["DEV-A3"], { enrolled: false });
  for (const kind of ["delete_user", "delete_face", "DATA DELETE USERINFO"]) {
    await assert.rejects(queue(ownerA, kind, "DEV-A3", x), /Unsupported command/);
  }
  await assert.rejects(db.query("insert into biometric_device_commands(organization_id, integration_id, device_serial, kind, command_text) values ($1,$2,'DEV-A3','delete_face','DATA DELETE BIODATA')", [orgA, intA]), /violates check constraint/);
  assert.match(await scalar("select app.biometric_command_text('delete_user', '7010')"), /^DATA DELETE USERINFO PIN=7010$/);
  await assert.rejects(db.query("select app.biometric_command_text('delete_user', '7010\tPIN=1')"), /Invalid enrollment ID/);
  await assert.rejects(db.query("select app.biometric_command_text('delete_user', null)"), /Invalid enrollment ID/);
  const enroll = await queue(ownerA, "enroll_face", "DEV-A3", x);
  assert.match((await cmdOf(enroll)).command_text, /^ENROLL_BIO TYPE=9\tNO=0\tPIN=7010/);
  await as(ownerA, () => db.query("select public.cancel_biometric_command($1)", [enroll]));
});

await test("0130: the two privileged functions stay closed to everyone but the service role", async () => {
  for (const fn of ["public.claim_next_biometric_command(text)", "public.complete_biometric_command(text, bigint, integer, text)", "app.biometric_member_archive_sync()"]) {
    assert.equal(await scalar("select has_function_privilege('anon', to_regprocedure($1), 'execute')", [fn]), false, fn);
    assert.equal(await scalar("select has_function_privilege('authenticated', to_regprocedure($1), 'execute')", [fn]), false, fn);
  }
  assert.equal(await scalar("select has_function_privilege('service_role', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')"), true);
});

// ── 0131: the queue speaks the device's door-control ("AC Push") language ──
const combined131 = readFileSync("supabase/apply/0131_combined.sql", "utf8");
const verify131 = readFileSync("supabase/apply/0131_verify.sql", "utf8");
const T = "\t";

await test("0131: before it lands the verify script reports FAIL, after it every check passes, and it applies twice", async () => {
  const before = (await db.query(verify131)).rows.filter((r) => r.result !== "PASS");
  assert.ok(before.length >= 6, "the column, the kinds, the text builder, the receiver function and the queue changes are all missing");
  await db.exec(combined131);
  await db.exec(combined131);
  await db.exec(readFileSync("supabase/migrations/0131_access_control_mode_commands.sql", "utf8"));
  assert.deepEqual((await db.query(verify131)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), []);
  // The 0130 verify script still passes: 0131 built on it without breaking what it checks.
  assert.deepEqual((await db.query(verify130)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), []);
});

const dialectOf = (serial) => scalar("select push_dialect from biometric_devices where serial = $1", [serial]);
const noteDialect = (serial, dialect) => asService(() => scalar("select public.biometric_device_note_dialect($1, $2)", [serial, dialect]));
const textFor = (dialect, kind, pin, name = null, finger = 0) => scalar("select app.biometric_command_text_for($1, $2, $3, $4, $5)", [dialect, kind, pin, name, finger]);

await test("0131: a device is attendance-mode until it says otherwise; only the receiver can record it; repeats change nothing", async () => {
  assert.equal(await dialectOf("DEV-A3"), "tna");
  assert.equal(await noteDialect("DEV-A3", "acc"), true);
  assert.equal(await dialectOf("DEV-A3"), "acc");
  assert.equal(await noteDialect("dev-a3", "acc"), false, "already recorded (and the serial is matched like everywhere else)");
  assert.equal(await noteDialect("NOT-LINKED", "acc"), false);
  await assert.rejects(noteDialect("DEV-A3", "weird"), /Unknown device mode/);
  await assert.rejects(db.query("select public.biometric_device_note_dialect('DEV-A3', 'tna')"), /Not authorized/, "not callable as an ordinary user");
  await assert.rejects(db.query("update biometric_devices set push_dialect = 'other' where serial = 'DEV-A3'"), /violates check constraint/);
  for (const fn of ["public.biometric_device_note_dialect(text, text)", "app.biometric_command_text_for(text, text, text, text, integer)"]) {
    assert.equal(await scalar("select has_function_privilege('anon', to_regprocedure($1), 'execute')", [fn]), false, fn);
    assert.equal(await scalar("select has_function_privilege('authenticated', to_regprocedure($1), 'execute')", [fn]), false, fn);
  }
});

await test("0131: door-control commands are exactly the ones the real device accepted; attendance-mode text is unchanged", async () => {
  assert.equal(await textFor("acc", "sync_users", null), "DATA QUERY tablename=user,fielddesc=*,filter=*");
  assert.equal(await textFor("acc", "query_user", "9994"), "DATA QUERY tablename=user,fielddesc=*,filter=Pin=9994");
  assert.equal(await textFor("acc", "upsert_user", "9994", "Zed Test"), `DATA UPDATE user CardNo=${T}Pin=9994${T}Password=${T}Group=1${T}StartTime=0${T}EndTime=0${T}Name=Zed Test${T}Privilege=0`);
  assert.equal(await textFor("acc", "authorize_user", "9994"), `DATA UPDATE userauthorize Pin=9994${T}AuthorizeTimezoneId=1${T}AuthorizeDoorId=1`);
  assert.equal(await textFor("acc", "delete_user", "9994"), "DATA DELETE user Pin=9994");
  assert.equal(await textFor("acc", "delete_authorization", "9994"), "DATA DELETE userauthorize Pin=9994");
  assert.equal(await textFor("acc", "enroll_face", "9994"), `ENROLL_BIO TYPE=9${T}NO=0${T}PIN=9994${T}RETRY=3${T}OVERWRITE=1`);
  assert.equal(await textFor("acc", "info", null), "INFO");
  // The same builder for the old language gives the same text as before.
  for (const kind of ["sync_users", "query_user", "upsert_user", "delete_user", "enroll_face"]) {
    assert.equal(await textFor("tna", kind, "9994", "Zed Test"), await scalar("select app.biometric_command_text($1, '9994', 'Zed Test', 0)", [kind]), kind);
  }
  assert.equal(await textFor(null, "delete_user", "9994"), "DATA DELETE USERINFO PIN=9994", "no language recorded means attendance mode");
  await assert.rejects(textFor("tna", "authorize_user", "9994"), /Unsupported command/, "no such thing in attendance mode");
});

await test("0131: nothing a person types can reach a door-control command", async () => {
  await assert.rejects(textFor("acc", "delete_user", `9994${T}Pin=1`), /Invalid enrollment ID/);
  await assert.rejects(textFor("acc", "authorize_user", null), /Invalid enrollment ID/);
  await assert.rejects(textFor("acc", "delete_authorization", "9994\nDATA DELETE user Pin=1"), /Invalid enrollment ID/);
  const hostile = await textFor("acc", "upsert_user", "9994", `Zed${T}Group=0\r\nDATA DELETE user Pin=1; "x"`);
  assert.doesNotMatch(hostile, /[\r\n]/);
  assert.equal(hostile.split(T).filter((cell) => cell.startsWith("Group=")).length, 1, "the name cannot add a field");
  assert.match(hostile, /Name=ZedGroup0DATA DELETE use\tPrivilege=0$/, "stripped to letters, numbers and a few marks, then cut to 24 characters");
  await assert.rejects(textFor("acc", "enroll_fingerprint", "9994"), /not available on this device mode yet/);
  assert.match(await textFor("tna", "enroll_fingerprint", "9994", null, 2), /^ENROLL_FP PIN=9994/);
});

let phone131 = 0;
const newMember131 = (first = "Zed") => mk(orgA, branchA1, first, "Test", `+9198200${String(++phone131).padStart(5, "0")}`);
/** Leftovers from an earlier test would be handed to the device first; start each claiming test clean. */
const clearQueue131 = () => db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent') and device_serial in ('DEV-A3', 'DEV-A4')");
const outstanding = (serial, memberId) =>
  rows("select kind, command_text, status from biometric_device_commands where device_serial = $1 and member_id = $2 order by created_at, device_cmd_id", [serial, memberId]);

await test("0131: enrolling a new person on a door-control device queues the person, their door permission, then the face, in that order", async () => {
  await clearQueue131();
  await db.query("update biometric_devices set users_synced_at = now() where serial in ('DEV-A3', 'DEV-A4')");
  const x = await newMember131("Zed");
  const faceId = await queue(ownerA, "enroll_face", "DEV-A3", x);
  assert.ok(faceId);
  const queued = await outstanding("DEV-A3", x);
  assert.deepEqual(queued.map((c) => c.kind), ["upsert_user", "authorize_user", "enroll_face"]);
  const pin = (await rows("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [x]))[0].essl_enrollment_id;
  assert.equal(queued[0].command_text, `DATA UPDATE user CardNo=${T}Pin=${pin}${T}Password=${T}Group=1${T}StartTime=0${T}EndTime=0${T}Name=Zed Test${T}Privilege=0`);
  assert.equal(queued[1].command_text, `DATA UPDATE userauthorize Pin=${pin}${T}AuthorizeTimezoneId=1${T}AuthorizeDoorId=1`);
  assert.equal(queued[2].command_text, `ENROLL_BIO TYPE=9${T}NO=0${T}PIN=${pin}${T}RETRY=3${T}OVERWRITE=1`);
  assert.equal((await ledger(pin)).face_status, "pending");

  // The device takes them one at a time, in order.
  const first = await claim("DEV-A3");
  assert.match(first.command, /^DATA UPDATE user CardNo=/);
  assert.equal(await claim("DEV-A3"), null, "nothing else until the first is answered");
  assert.equal((await complete("DEV-A3", first.device_cmd_id, 0)).status, "succeeded");
  assert.deepEqual(await holders(pin), ["DEV-A3"], "the person now exists on the device");
  const second = await claim("DEV-A3");
  assert.match(second.command, /^DATA UPDATE userauthorize Pin=/);
  await complete("DEV-A3", second.device_cmd_id, 0);
  assert.equal((await ledger(pin)).face_status, "pending", "a permission is not a face");
  const third = await claim("DEV-A3");
  assert.match(third.command, /^ENROLL_BIO TYPE=9/);
  assert.equal((await ledger(pin)).face_status, "awaiting_device");
  assert.equal((await complete("DEV-A3", third.device_cmd_id, 0)).status, "succeeded");
  const row = await ledger(pin);
  assert.equal(row.face_status, "enrolled");
  assert.ok(row.face_enrolled_at);
  assert.deepEqual((await outstanding("DEV-A3", x)).map((c) => c.status), ["succeeded", "succeeded", "succeeded"]);

  // A second face for someone who is already on the device needs no new person.
  const again = await queue(ownerA, "enroll_face", "DEV-A3", x);
  assert.deepEqual((await outstanding("DEV-A3", x)).filter((c) => c.status === "queued").map((c) => c.kind), ["enroll_face"]);
  await as(ownerA, () => db.query("select public.cancel_biometric_command($1)", [again]));
});

await test("0131: an attendance-mode device gets exactly what it got before: no door permission, the old text", async () => {
  const x = await newMember131("Old");
  await queue(ownerA, "enroll_face", "DEV-A4", x);
  const queued = await outstanding("DEV-A4", x);
  assert.deepEqual(queued.map((c) => c.kind), ["upsert_user", "enroll_face"]);
  assert.match(queued[0].command_text, /^DATA UPDATE USERINFO PIN=/);
  assert.match(queued[1].command_text, /^ENROLL_BIO TYPE=9/);
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where kind in ('authorize_user', 'delete_authorization') and device_serial = 'DEV-A4'"), 0);
});

await test("0131: creating a person on a door-control device on its own still queues their door permission, and queueing twice is refused", async () => {
  const x = await newMember131("Solo");
  const id = await queue(ownerA, "upsert_user", "DEV-A3", x);
  assert.ok(id);
  assert.deepEqual((await outstanding("DEV-A3", x)).map((c) => c.kind), ["upsert_user", "authorize_user"]);
  await assert.rejects(queue(ownerA, "upsert_user", "DEV-A3", x), /already waiting/);
});

await test("0131: a face the device refused because it had only just reconnected (-12) is asked again, up to 4 tries, with no failure shown meanwhile", async () => {
  await clearQueue131();
  await db.query("update biometric_devices set users_synced_at = now() where serial = 'DEV-A3'");
  const x = await heldMember("7101", ["DEV-A3"], { enrolled: false });
  const faceId = await queue(ownerA, "enroll_face", "DEV-A3", x);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const got = await claim("DEV-A3");
    assert.equal(got.id, faceId, `try ${attempt} hands the same command over`);
    assert.equal((await ledger("7101")).face_status, "awaiting_device");
    const result = await complete("DEV-A3", got.device_cmd_id, -12);
    assert.equal(result.status, "queued", `try ${attempt} is queued again`);
    assert.equal((await ledger("7101")).face_status, "pending", "still on its way, not a failure");
    assert.equal((await cmdOf(faceId)).status, "queued");
  }
  const last = await claim("DEV-A3");
  assert.equal((await cmdOf(faceId)).attempts, 4);
  assert.equal((await complete("DEV-A3", last.device_cmd_id, -12)).status, "failed", "the fourth is the last");
  assert.equal((await ledger("7101")).face_status, "failed");
  assert.equal((await cmdOf(faceId)).result_detail, "The device was busy. Try again in a moment.");
});

await test("0131: 'already on the device' and 'nobody presented a face' are put in words and fail the face (no retry)", async () => {
  await clearQueue131();
  const x = await heldMember("7102", ["DEV-A3"], { enrolled: false });
  for (const [code, words] of [[5, /already on the device under another ID/], [6, /Nobody presented a face in time/]]) {
    const id = await queue(ownerA, "enroll_face", "DEV-A3", x);
    const got = await claim("DEV-A3");
    assert.equal((await complete("DEV-A3", got.device_cmd_id, code)).status, "failed", String(code));
    assert.equal((await cmdOf(id)).status, "failed");
    assert.match((await cmdOf(id)).result_detail, words);
    assert.equal((await ledger("7102")).face_status, "failed");
  }
  // Another kind of command keeps the device's own words.
  const y = await heldMember("7103", ["DEV-A3"], { enrolled: false });
  const upsert = await queue(ownerA, "upsert_user", "DEV-A3", y).catch(() => null);
  assert.equal(upsert, null, "an ID that already exists on the device is not overwritten");
});

await test("0131: fingerprints cannot be enrolled from MyFitDesk on a door-control device yet, and nothing is queued; attendance mode still can", async () => {
  const x = await newMember131("Fing");
  await assert.rejects(queue(ownerA, "enroll_fingerprint", "DEV-A3", x), /not available on this device mode yet/);
  assert.equal((await outstanding("DEV-A3", x)).length, 0, "not even the person");
  const y = await newMember131("FingOld");
  assert.ok(await queue(ownerA, "enroll_fingerprint", "DEV-A4", y, 2));
});

await test("0131: reading the device's users in door-control mode counts as done when it answers with a number of rows", async () => {
  await clearQueue131();
  await db.query("update biometric_devices set users_synced_at = null where serial = 'DEV-A3'");
  const id = await queue(ownerA, "sync_users", "DEV-A3");
  assert.equal((await cmdOf(id)).command_text, "DATA QUERY tablename=user,fielddesc=*,filter=*");
  const got = await claim("DEV-A3");
  assert.equal((await complete("DEV-A3", got.device_cmd_id, 4)).status, "succeeded", "Return is the row count");
  assert.equal(await scalar("select users_synced_at is not null from biometric_devices where serial = 'DEV-A3'"), true);
  const failed = await queue(ownerA, "sync_users", "DEV-A3");
  const second = await claim("DEV-A3");
  assert.equal((await complete("DEV-A3", second.device_cmd_id, -1004)).status, "failed", "a real error is still an error");
  assert.ok(failed);
});

await test("0131: preparing a device writes the read in the device's own language", async () => {
  await db.query("update biometric_devices set users_synced_at = null where serial in ('DEV-A3', 'DEV-A4')");
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  const [idA3, idA4] = [await idOf("DEV-A3"), await idOf("DEV-A4")];
  assert.equal(await as(ownerA, () => scalar("select public.prepare_device_for_enrollment($1)", [idA3])), true);
  assert.equal(await as(ownerA, () => scalar("select public.prepare_device_for_enrollment($1)", [idA4])), true);
  assert.equal(await scalar("select command_text from biometric_device_commands where device_serial = 'DEV-A3' and kind = 'sync_users' and status = 'queued'"), "DATA QUERY tablename=user,fielddesc=*,filter=*");
  assert.equal(await scalar("select command_text from biometric_device_commands where device_serial = 'DEV-A4' and kind = 'sync_users' and status = 'queued'"), "DATA QUERY USERINFO");
  await db.query("update biometric_device_commands set status = 'cancelled' where status in ('queued', 'sent')");
  await db.query("update biometric_devices set users_synced_at = now() where serial in ('DEV-A3', 'DEV-A4')");
});

await test("0131: archiving removes the person and their door permission on a door-control device, the person only on an attendance one, and a restore cancels both", async () => {
  await clearQueue131();
  const x = await heldMember("7110", ["DEV-A3", "DEV-A4"]);
  await archive(x);
  const all = await rows("select device_serial, kind, command_text, status from biometric_device_commands where member_id = $1 and kind in ('delete_user', 'delete_authorization') order by device_serial, device_cmd_id", [x]);
  assert.deepEqual(all.map((c) => [c.device_serial, c.kind]), [["DEV-A3", "delete_user"], ["DEV-A3", "delete_authorization"], ["DEV-A4", "delete_user"]]);
  assert.equal(all[0].command_text, "DATA DELETE user Pin=7110");
  assert.equal(all[1].command_text, "DATA DELETE userauthorize Pin=7110");
  assert.equal(all[2].command_text, "DATA DELETE USERINFO PIN=7110", "the attendance-mode device gets the old command");
  assert.ok(all.every((c) => c.status === "queued"));
  // Delivered in order, person first.
  const a = await claim("DEV-A3");
  assert.equal(a.command, "DATA DELETE user Pin=7110");
  await complete("DEV-A3", a.device_cmd_id, 0);
  assert.deepEqual(await holders("7110"), ["DEV-A4"]);
  const b = await claim("DEV-A3");
  assert.equal(b.command, "DATA DELETE userauthorize Pin=7110");
  assert.equal((await complete("DEV-A3", b.device_cmd_id, 0)).status, "succeeded");
  // Restoring before the other device collects cancels what is still waiting (both kinds).
  await restore(x);
  assert.deepEqual((await rows("select status from biometric_device_commands where member_id = $1 and kind in ('delete_user', 'delete_authorization') and device_serial = 'DEV-A4'", [x])).map((c) => c.status), ["cancelled"]);
});

await test("0131: archiving also cancels a door permission still waiting for the device", async () => {
  const x = await newMember131("Gone");
  await queue(ownerA, "enroll_face", "DEV-A3", x);
  const pin = (await rows("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [x]))[0].essl_enrollment_id;
  await archive(x);
  const statuses = await rows("select kind, status from biometric_device_commands where member_id = $1 and kind in ('upsert_user', 'authorize_user', 'enroll_face') order by device_cmd_id", [x]);
  assert.deepEqual(statuses.map((c) => c.status), ["cancelled", "cancelled", "cancelled"]);
  assert.equal((await ledger(pin)).face_status, "none");
});

await test("0131: a signed-in user still cannot queue the internal kinds, and the privileged functions stay closed", async () => {
  const x = await newMember131("Nope");
  for (const kind of ["authorize_user", "delete_authorization", "delete_user"]) {
    await assert.rejects(queue(ownerA, kind, "DEV-A3", x), /Unsupported command/, kind);
  }
  await assert.rejects(db.query("insert into biometric_device_commands(organization_id, integration_id, device_serial, kind, command_text) values ($1,$2,'DEV-A3','delete_face','x')", [orgA, intA]), /violates check constraint/);
  for (const fn of ["public.claim_next_biometric_command(text)", "public.complete_biometric_command(text, bigint, integer, text)", "app.biometric_member_archive_sync()"]) {
    assert.equal(await scalar("select has_function_privilege('anon', to_regprocedure($1), 'execute')", [fn]), false, fn);
    assert.equal(await scalar("select has_function_privilege('authenticated', to_regprocedure($1), 'execute')", [fn]), false, fn);
  }
  assert.equal(await scalar("select has_function_privilege('authenticated', to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)'), 'execute')"), true);
  assert.equal(await scalar("select has_function_privilege('anon', to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)'), 'execute')"), false);
});

// ── 0132: the door enforces each member's membership dates ──
// The core table, as far as the window needs it (the real one has more columns and an overlap rule).
await db.exec(`
  create table public.member_subscriptions(
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, member_id uuid not null,
    branch_id uuid not null, status text not null default 'active' check (status in ('active', 'frozen', 'expired', 'cancelled')),
    start_date date not null, end_date date not null, deleted_at timestamptz);
`);
const combined132 = readFileSync("supabase/apply/0132_combined.sql", "utf8");
const verify132 = readFileSync("supabase/apply/0132_verify.sql", "utf8");
/** A calendar day relative to today in the gym's own time zone, as the device writes it. */
const dayCode = (n) => scalar("select to_char((now() at time zone 'Asia/Kolkata')::date + $1::int, 'YYYYMMDD')", [n]);
const dayIso = (n) => scalar("select to_char((now() at time zone 'Asia/Kolkata')::date + $1::int, 'YYYY-MM-DD')", [n]);
const addTerm = async (memberId, startOffset, endOffset, status = "active") =>
  scalar("insert into member_subscriptions(organization_id, member_id, branch_id, status, start_date, end_date) values ($1,$2,$3,$4,(now() at time zone 'Asia/Kolkata')::date + $5::int,(now() at time zone 'Asia/Kolkata')::date + $6::int) returning id",
    [orgA, memberId, branchA1, status, startOffset, endOffset]);
const windowOf = async (memberId) =>
  (await rows("select to_char(start_date, 'YYYYMMDD') as s, to_char(end_date, 'YYYYMMDD') as e from app.member_door_window($1)", [memberId]))[0];
const validityRow = (pin, s, e, name = "Zed Test") =>
  `DATA UPDATE user CardNo=${T}Pin=${pin}${T}Password=${T}Group=1${T}StartTime=${s}${T}EndTime=${e}${T}Name=${name}${T}Privilege=0`;
const pinOf = async (memberId) => (await rows("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [memberId]))[0]?.essl_enrollment_id;
const validityCmds = (serial, memberId, statuses = ["queued", "sent"]) =>
  rows("select kind, command_text, status, attempts from biometric_device_commands where device_serial = $1 and member_id = $2 and kind = 'set_validity' and status = any($3) order by device_cmd_id", [serial, memberId, statuses]);

await test("0132: before it lands the verify script reports FAIL, after it every check passes, and it applies twice", async () => {
  const before = (await db.query(verify132)).rows.filter((r) => r.result !== "PASS");
  assert.ok(before.length >= 8, "the kind, the window, the row text, the trigger and the retry are all missing");
  await db.exec(combined132);
  await db.exec(combined132);
  await db.exec(readFileSync("supabase/migrations/0132_door_validity_dates.sql", "utf8"));
  assert.deepEqual((await db.query(verify132)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), []);
  assert.deepEqual((await db.query(verify131)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name), [], "0131's own checks still hold");
});

await test("0132: the window comes from active terms that are not over: earliest start to latest end, the last day included", async () => {
  const none = await newMember131("None");
  assert.deepEqual(await windowOf(none), { s: null, e: await dayCode(-1) }, "never had a membership: yesterday, which the door refuses");

  const current = await newMember131("Cur");
  await addTerm(current, -5, 5);
  assert.deepEqual(await windowOf(current), { s: await dayCode(-5), e: await dayCode(5) });

  const advance = await newMember131("Adv"); // paid in advance: the renewal is booked to start when this one ends
  await addTerm(advance, -25, 5);
  assert.deepEqual(await windowOf(advance), { s: await dayCode(-25), e: await dayCode(5) });
  await addTerm(advance, 6, 35);
  assert.deepEqual(await windowOf(advance), { s: await dayCode(-25), e: await dayCode(35) }, "extended by the booked renewal, with no gap at the door");

  const lastDay = await newMember131("Last");
  await addTerm(lastDay, -29, 0);
  assert.deepEqual(await windowOf(lastDay), { s: await dayCode(-29), e: await dayCode(0) }, "a term that ends today still counts today");

  const over = await newMember131("Over");
  await addTerm(over, -30, -1);
  assert.deepEqual(await windowOf(over), { s: null, e: await dayCode(-1) }, "ended yesterday: blocked");

  const future = await newMember131("Future"); // recorded from a later date, no history
  await addTerm(future, 3, 33);
  assert.deepEqual(await windowOf(future), { s: await dayCode(3), e: await dayCode(33) }, "start date strict: not before it");

  const frozen = await newMember131("Frozen");
  await addTerm(frozen, -5, 25, "frozen");
  assert.deepEqual(await windowOf(frozen), { s: null, e: await dayCode(-1) }, "a frozen membership does not open the door");

  const cancelled = await newMember131("Cancelled");
  await addTerm(cancelled, -5, 25, "cancelled");
  await addTerm(cancelled, -2, 20, "expired");
  const gone = await addTerm(cancelled, -1, 40);
  await db.query("update member_subscriptions set deleted_at = now() where id = $1", [gone]);
  assert.deepEqual(await windowOf(cancelled), { s: null, e: await dayCode(-1) }, "cancelled, expired and deleted terms count for nothing");
});

await test("0132: the date format is the one the device accepted, and nothing a person types can reach it", async () => {
  assert.equal(await scalar("select app.biometric_door_date(date '2026-10-05')"), "20261005");
  assert.equal(await scalar("select app.biometric_door_date(null)"), "0");
  assert.equal(await scalar("select app.biometric_user_row_text('ZZ84748A', 'Zed Test', date '2026-10-26', date '2026-12-31')"), validityRow("ZZ84748A", "20261026", "20261231"));
  assert.equal(await scalar("select app.biometric_user_row_text('9994', 'Zed', null, date '2026-10-25')"), validityRow("9994", "0", "20261025", "Zed"));
  await assert.rejects(scalar("select app.biometric_user_row_text($1, 'Zed', null, null)", [`9994${T}Pin=1`]), /Invalid enrollment ID/);
  const hostile = await scalar("select app.biometric_user_row_text('9994', $1, null, null)", [`Zed${T}EndTime=0\r\nDATA DELETE user Pin=1`]);
  assert.doesNotMatch(hostile, /[\r\n]/);
  assert.equal(hostile.split(T).filter((cell) => cell.startsWith("EndTime=")).length, 1, "the name cannot add or change a date");
});

await test("0132: a new person on a door-control device is created with their window already in the row; a member with no membership is refused at the door from the start", async () => {
  await clearQueue131();
  await db.query("update biometric_devices set users_synced_at = now() where serial in ('DEV-A3', 'DEV-A4')");
  const x = await newMember131("Zed");
  await queue(ownerA, "enroll_face", "DEV-A3", x);
  const pin = await pinOf(x);
  const queued = await outstanding("DEV-A3", x);
  assert.deepEqual(queued.map((c) => c.kind), ["upsert_user", "authorize_user", "enroll_face"]);
  assert.equal(queued[0].command_text, validityRow(pin, "0", await dayCode(-1)));

  const y = await newMember131("Zed");
  await addTerm(y, 0, 29);
  await queue(ownerA, "enroll_face", "DEV-A3", y);
  const pinY = await pinOf(y);
  assert.equal((await outstanding("DEV-A3", y))[0].command_text, validityRow(pinY, await dayCode(0), await dayCode(29)));

  // An attendance-mode device is told nothing about dates: it has no way to enforce them.
  const old = await newMember131("Old");
  await addTerm(old, 0, 29);
  await queue(ownerA, "enroll_face", "DEV-A4", old);
  assert.match((await outstanding("DEV-A4", old))[0].command_text, /^DATA UPDATE USERINFO PIN=.*StartDatetime=0\tEndDatetime=0$/);
  await clearQueue131();
});

/** A member created and enrolled through the queue (so the ID is MyFitDesk's), with the device confirmed to hold them. */
const onDevice = async (first, serial = "DEV-A3") => {
  await clearQueue131();
  await db.query("update biometric_devices set users_synced_at = now() where serial = $1", [serial]);
  const m = await newMember131(first);
  await queue(ownerA, "enroll_face", serial, m);
  // A door-control device is told the person, their door permission, then the face; an attendance one has no permission.
  for (let n = serial === "DEV-A4" ? 2 : 3; n > 0; n--) {
    await complete(serial, (await claim(serial)).device_cmd_id, 0);
  }
  assert.deepEqual(await holders(await pinOf(m)), [serial]);
  return m;
};

await test("0132: selling a membership sends the member's dates to the device; a renewal paid in advance extends them; waiting updates are merged", async () => {
  const x = await onDevice("Zed");
  const pin = await pinOf(x);
  assert.equal((await validityCmds("DEV-A3", x)).length, 0, "nothing until a term changes");

  const first = await addTerm(x, 0, 29);
  let waiting = await validityCmds("DEV-A3", x);
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].command_text, validityRow(pin, await dayCode(0), await dayCode(29)));

  await addTerm(x, 30, 59); // paid in advance
  waiting = await validityCmds("DEV-A3", x);
  assert.equal(waiting.length, 1, "merged into the one that is waiting, not stacked");
  assert.equal(waiting[0].command_text, validityRow(pin, await dayCode(0), await dayCode(59)));

  // The device takes it. A change made while it is with the device queues the next one.
  const sent = await claim("DEV-A3");
  assert.equal(sent.command, validityRow(pin, await dayCode(0), await dayCode(59)));
  await db.query("update member_subscriptions set status = 'cancelled' where member_id = $1 and start_date > (now() at time zone 'Asia/Kolkata')::date", [x]);
  assert.deepEqual((await validityCmds("DEV-A3", x)).map((c) => c.status), ["sent", "queued"], "the one in flight does not block the next");
  assert.equal((await complete("DEV-A3", sent.device_cmd_id, 0)).status, "succeeded");
  const next = await claim("DEV-A3");
  assert.equal(next.command, validityRow(pin, await dayCode(0), await dayCode(29)), "back to the first term only");
  await complete("DEV-A3", next.device_cmd_id, 0);

  // Freeze blocks the door; unfreeze (which moves the end date by the paused days) restores it.
  await db.query("update member_subscriptions set status = 'frozen' where id = $1", [first]);
  assert.equal((await validityCmds("DEV-A3", x))[0].command_text, validityRow(pin, "0", await dayCode(-1)));
  await db.query("update member_subscriptions set status = 'active', end_date = end_date + 2 where id = $1", [first]);
  const restored = await validityCmds("DEV-A3", x);
  assert.equal(restored.length, 1, "the freeze and the unfreeze merged into one");
  assert.equal(restored[0].command_text, validityRow(pin, await dayCode(0), await dayCode(31)));

  // Cancelling the last term blocks.
  await db.query("update member_subscriptions set status = 'cancelled' where id = $1", [first]);
  assert.equal((await validityCmds("DEV-A3", x))[0].command_text, validityRow(pin, "0", await dayCode(-1)));
  // Deleting a term (the rollback of a failed payment) is a change too.
  const extra = await addTerm(x, 0, 10);
  assert.equal((await validityCmds("DEV-A3", x))[0].command_text, validityRow(pin, await dayCode(0), await dayCode(10)));
  await db.query("delete from member_subscriptions where id = $1", [extra]);
  assert.equal((await validityCmds("DEV-A3", x))[0].command_text, validityRow(pin, "0", await dayCode(-1)));
});

await test("0132: a term recorded before the person is on the device goes into the row that creates them, with no extra command", async () => {
  await clearQueue131();
  await db.query("update biometric_devices set users_synced_at = now() where serial = 'DEV-A3'");
  const x = await newMember131("Early");
  await queue(ownerA, "enroll_face", "DEV-A3", x);
  const pin = await pinOf(x);
  await addTerm(x, 3, 33); // recorded from a later date
  assert.equal((await validityCmds("DEV-A3", x)).length, 0);
  const created = (await outstanding("DEV-A3", x)).find((c) => c.kind === "upsert_user");
  assert.equal(created.command_text, validityRow(pin, await dayCode(3), await dayCode(33), "Early Test"));
  // Once the creating row is with the device, a change queues its own update after it.
  await claim("DEV-A3");
  await addTerm(x, 34, 60);
  assert.deepEqual((await validityCmds("DEV-A3", x)).map((c) => c.status), ["queued"]);
});

await test("0132: only people MyFitDesk created on a door-control device are touched", async () => {
  await clearQueue131();
  // An ID somebody typed in, one on an attendance device, an archived member and one with no ID.
  const typed = await heldMember("7201", ["DEV-A3"]);
  await addTerm(typed, 0, 29);
  const attendance = await onDevice("Att", "DEV-A4");
  await addTerm(attendance, 0, 29);
  const none = await newMember131("NoId");
  await addTerm(none, 0, 29);
  const gone = await onDevice("Gone");
  await archive(gone);
  await db.query("update biometric_device_commands set status = 'cancelled' where status = 'queued' and kind = 'set_validity'");
  await addTerm(gone, 0, 29);
  for (const m of [typed, attendance, none, gone]) {
    assert.equal((await validityCmds("DEV-A3", m)).length + (await validityCmds("DEV-A4", m)).length, 0);
  }
  assert.equal(await scalar("select count(*)::int from biometric_device_commands where kind = 'set_validity' and device_serial = 'DEV-A4'"), 0);
});

await test("0132: a date update the device took but never answered is asked again, and it never quietly expires", async () => {
  const x = await onDevice("Slow");
  const pin = await pinOf(x);
  await addTerm(x, 0, 29);
  const first = await claim("DEV-A3");
  assert.equal(first.command, validityRow(pin, await dayCode(0), await dayCode(29), "Slow Test"));
  await db.query("update biometric_device_commands set sent_at = now() - interval '3 minutes' where id = $1", [first.id]);
  const again = await claim("DEV-A3");
  assert.equal(again.id, first.id, "the same command is handed over again");
  assert.equal((await cmdOf(first.id)).attempts, 2);
  // If a newer update was queued meanwhile, the old one is dropped and only the newest goes out.
  await db.query("update biometric_device_commands set sent_at = now() - interval '3 minutes' where id = $1", [first.id]);
  await addTerm(x, 30, 59);
  const newest = await claim("DEV-A3");
  assert.notEqual(newest.id, first.id);
  assert.equal(newest.command, validityRow(pin, await dayCode(0), await dayCode(59), "Slow Test"));
  assert.equal((await cmdOf(first.id)).status, "cancelled");
  assert.ok(new Date((await cmdOf(newest.id)).expires_at) > new Date(Date.now() + 29 * 86400000), "waits 30 days, not 24 hours");
  // A refusal by the device is a failure in the log, not a silent success.
  assert.equal((await complete("DEV-A3", newest.device_cmd_id, -1)).status, "failed");
});

await test("0132: a signed-in user cannot queue it, and the backfill is the owner's: one device, MyFitDesk's own people, nothing for an attendance device", async () => {
  const x = await newMember131("Nope");
  await assert.rejects(queue(ownerA, "set_validity", "DEV-A3", x), /Unsupported command/);
  await assert.rejects(as(ownerA, () => db.query("select app.queue_member_validity($1)", [x])), /permission denied/);

  await clearQueue131();
  const a = await onDevice("Back");
  const b = await onDevice("Back");
  await addTerm(a, 0, 29);
  await db.query("update biometric_device_commands set status = 'cancelled' where status = 'queued'");
  const id = await idOf("DEV-A3");
  const count = await as(ownerA, () => scalar("select public.queue_validity_backfill($1)", [id]));
  assert.ok(count >= 2, "everyone MyFitDesk put on the device");
  assert.equal((await validityCmds("DEV-A3", a))[0].command_text, validityRow(await pinOf(a), await dayCode(0), await dayCode(29), "Back Test"));
  assert.equal((await validityCmds("DEV-A3", b))[0].command_text, validityRow(await pinOf(b), "0", await dayCode(-1), "Back Test"));
  assert.equal(await as(ownerA, () => scalar("select public.queue_validity_backfill($1)", [id])), count, "asking twice merges, never stacks");
  assert.equal((await validityCmds("DEV-A3", a)).length, 1);

  await assert.rejects(as(staffA1, () => scalar("select public.queue_validity_backfill($1)", [id])), /Only the owner/);
  await assert.rejects(as(ownerB, () => scalar("select public.queue_validity_backfill($1)", [id])), /Only the owner/);
  const attendanceId = await idOf("DEV-A4");
  await assert.rejects(as(ownerA, () => scalar("select public.queue_validity_backfill($1)", [attendanceId])), /attendance mode/);
  await clearQueue131();
});

const verifySql = readFileSync("supabase/apply/0122_verify.sql", "utf8");
await test("verify script: every check passes on the final schema", async () => {
  const failed = (await db.query(verifySql)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name);
  assert.deepEqual(failed, []);
});

await test("verify script: reports FAIL for what is missing, instead of erroring", async () => {
  const fresh = new PGlite();
  await fresh.exec("create schema app; create table public.dummy(id int);");
  const result = (await fresh.query(verifySql)).rows;
  assert.ok(result.length >= 15);
  assert.ok(result.every((r) => r.result === "FAIL"));
});

// ── 0133: only trusted relay traffic and matching enrollment attempts are admitted ──
const migration133 = readFileSync("supabase/migrations/0133_secure_essl_relay.sql", "utf8");
await db.exec(migration133);
await db.exec(migration133);
const admit = (serial, nonce = crypto.randomUUID(), sentAt = new Date().toISOString()) =>
  asService(() => scalar("select public.accept_biometric_relay_request($1,$2,$3)", [serial, nonce, sentAt]));
const handback = (serial, pin) => asService(() => scalar("select public.authorize_biometric_handback($1,$2)", [serial, pin]));

await test("0133: signed-in clients cannot admit requests, authorize template writes or read nonces", async () => {
  await assert.rejects(as(ownerA, () => scalar("select public.accept_biometric_relay_request('DEV-A3',gen_random_uuid(),now())")), /permission denied/);
  await assert.rejects(as(ownerA, () => scalar("select public.authorize_biometric_handback('DEV-A3','1')")), /permission denied/);
  await assert.rejects(as(ownerA, () => rows("select * from app.biometric_relay_requests")), /permission denied/);
  assert.equal(await scalar("select has_function_privilege('anon','public.authorize_biometric_handback(text,text)','execute')"), false);
});
await test("0133: active device requests are admitted once; replay, old/future envelopes and unknown or disabled devices are rejected", async () => {
  const nonce = crypto.randomUUID();
  assert.equal(await admit("DEV-A3", nonce), "accepted");
  assert.equal(await admit("DEV-A3", nonce), "replay");
  for (const offset of [-61_000,61_000]) assert.equal(await admit("DEV-A3", crypto.randomUUID(), new Date(Date.now()+offset).toISOString()), "stale");
  assert.equal(await admit("UNKNOWN"), "inactive");
  await db.query("update biometric_devices set status='disabled' where serial='DEV-A3'");
  assert.equal(await admit("DEV-A3"), "inactive");
  await db.query("update biometric_devices set status='active' where serial='DEV-A3'");
});
await test("0133: the origin enforces a per-device rate limit and keeps replay memory longer than the signature lifetime", async () => {
  await db.exec("delete from app.biometric_relay_requests");
  await db.exec("insert into app.biometric_relay_requests(nonce,device_serial) select gen_random_uuid(),'DEV-A3' from generate_series(1,240)");
  assert.equal(await admit("DEV-A3"), "rate_limited");
  assert.equal(await admit("DEV-A4"), "accepted", "another device has its own budget");
  await db.exec("update app.biometric_relay_requests set received_at=now()-interval '6 minutes' where device_serial='DEV-A3'");
  assert.equal(await admit("DEV-A3"), "accepted");
  assert.equal(await scalar("select count(*)::int from app.biometric_relay_requests where received_at<now()-interval '5 minutes'"), 0);
});
await test("0133: hand-back requires the exact device/PIN of a recent member face capture and is single-use", async () => {
  await clearQueue131();
  const member = await newMember131("Secure");
  await queue(ownerA,"enroll_face","DEV-A3",member);
  const pin = await pinOf(member);
  assert.equal(await handback("DEV-A3",pin),null,"not yet delivered");
  let next = await claim("DEV-A3"); await complete("DEV-A3",next.device_cmd_id,0);
  next = await claim("DEV-A3"); await complete("DEV-A3",next.device_cmd_id,0);
  next = await claim("DEV-A3");
  assert.equal(await handback("DEV-A4",pin),null,"wrong device");
  assert.equal(await handback("DEV-A3","WRONGPIN"),null,"wrong PIN");
  assert.equal(await handback("DEV-A3",pin),next.id);
  assert.equal(await handback("DEV-A3",pin),null,"not reusable");
  await complete("DEV-A3",next.device_cmd_id,0);
});
await test("0133: failed, old and archived-member captures cannot authorize hand-back", async () => {
  await clearQueue131();
  const member = await newMember131("Denied");
  await queue(ownerA,"enroll_face","DEV-A3",member);
  const pin = await pinOf(member);
  let next = await claim("DEV-A3"); await complete("DEV-A3",next.device_cmd_id,0);
  next = await claim("DEV-A3"); await complete("DEV-A3",next.device_cmd_id,0);
  next = await claim("DEV-A3");
  await db.query("update biometric_device_commands set sent_at=now()-interval '11 minutes' where id=$1",[next.id]);
  assert.equal(await handback("DEV-A3",pin),null);
  await db.query("update biometric_device_commands set sent_at=now(),status='failed' where id=$1",[next.id]);
  assert.equal(await handback("DEV-A3",pin),null);
  await db.query("update biometric_device_commands set status='succeeded' where id=$1",[next.id]);
  await archive(member);
  assert.equal(await handback("DEV-A3",pin),null);
});

// -- 0142: the member ID is the device ID --
await db.exec("alter table public.members add column if not exists member_code text");
await db.exec(readFileSync("supabase/migrations/0142_member_code_as_device_id.sql", "utf8"));
const withCode = async (phone, code) => {
  const id = await mk(orgA, branchA1, "Code", "Holder", phone);
  await db.query("update members set member_code = $2 where id = $1", [id, code]);
  return id;
};
await test("0142: a member's first enrollment ID is their member ID", async () => {
  const member = await withCode("+919800009901", "GS99398A");
  assert.deepEqual(await allocate(ownerA, member), { enrollment_id: "GS99398A", allocated: true });
  const row = await ledger("GS99398A");
  assert.equal(row.source, "allocated");
  assert.equal(row.holder, "member");
  assert.equal(row.member_id, member);
  assert.equal(row.enrollment_number, null, "a letter ID is outside the numbering");
  assert.equal(await scalar("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [member]), "GS99398A");
  assert.deepEqual(await allocate(ownerA, member), { enrollment_id: "GS99398A", allocated: false }, "asking again returns the same ID");
});
await test("0142: a member ID already held in the gym, or a member without one, falls back to a free number", async () => {
  const clash = await withCode("+919800009902", "GS99398A");
  const numeric = (await allocate(ownerA, clash)).enrollment_id;
  assert.match(numeric, /^[0-9]+$/, "the member ID is taken, so a number is used");
  const none = await mk(orgA, branchA1, "No", "Code", "+919800009903");
  assert.match((await allocate(ownerA, none)).enrollment_id, /^[0-9]+$/, "no member ID, so a number is used");
});
await test("0142: a member who already holds a number keeps it", async () => {
  const held = await mk(orgA, branchA1, "Held", "Number", "+919800009904");
  const first = (await allocate(ownerA, held)).enrollment_id;
  await db.query("update members set member_code = 'GS11111A' where id = $1", [held]);
  assert.deepEqual(await allocate(ownerA, held), { enrollment_id: first, allocated: false });
});

console.log(`\n${checks} checks passed`);
