// Migration 0123 (device history, locked serial) and AdminMyFitdesk 1035 (change a
// serial with a reason, read the history) against a real Postgres (PGlite), on top
// of the real 0113, 0115, 0121, 0122 and 1034. RLS and permissions are exercised
// through `set role authenticated`, never as the superuser.
// Run: node scripts/test-biometric-device-history-db.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const ADMIN_1034 = "../AdminMyFitdesk/supabase/migrations/1034_biometric_devices_admin.sql";
const ADMIN_1035 = "../AdminMyFitdesk/supabase/migrations/1035_biometric_device_admin_history.sql";
if (!existsSync(ADMIN_1034) || !existsSync(ADMIN_1035)) {
  console.log("SKIP: the AdminMyFitdesk repo is not next to this one, so 1034/1035 cannot be tested.");
  process.exit(0);
}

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
const ownerB = "b0000000-0000-4000-8000-0000000000f1";
const admin = "d0000000-0000-4000-8000-0000000000f1";
const pkg = "e0000000-0000-4000-8000-000000000001";
const smOwner = "a0000000-0000-4000-8000-0000000000c1";

await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth; create schema app;
  grant usage on schema auth, app, public to authenticated, service_role;
  create table auth.users(id uuid primary key, email text);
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
  create table public.admin_audit_log(id bigserial primary key, admin_id uuid, action text, target_organization_id uuid, detail jsonb, at timestamptz default now());
  create function app.has_platform_permission(p text) returns boolean language sql stable as
    $$ select auth.uid() = '${admin}'::uuid $$;
  create function app.require_reason(p text) returns text language plpgsql immutable as
    $$ begin if p is null or char_length(btrim(p)) < 3 then raise exception 'A reason is required' using errcode='22023'; end if; return btrim(p); end $$;
  create function app.log_admin_action(a text, o uuid, et text, ei text, ov jsonb, nv jsonb, r text, x jsonb default '{}')
    returns void language sql as $$ insert into public.admin_audit_log(admin_id, action, target_organization_id, detail)
    values (auth.uid(), a, o, jsonb_build_object('reason', r, 'from', ov, 'to', nv) || coalesce(x, '{}')) $$;
`);
await db.exec(`
  insert into auth.users values ('${ownerA}', 'owner-a@gym.test'), ('${ownerB}', 'owner-b@gym.test'), ('${admin}', 'admin@myfitdesk.test');
  insert into organizations values ('${orgA}', 'Gym A'), ('${orgB}', 'Gym B');
  insert into branches(id, organization_id, name) values
    ('${branchA1}', '${orgA}', 'Main'), ('${branchA2}', '${orgA}', 'Second'), ('${branchB}', '${orgB}', 'B main');
  insert into staff_memberships(id, user_id, organization_id, role, branch_id) values
    ('${smOwner}', '${ownerA}', '${orgA}', 'owner', null), (gen_random_uuid(), '${ownerB}', '${orgB}', 'owner', null);
  insert into platform_packages values ('${pkg}', 'smart');
  insert into organization_subscriptions values
    ('${orgA}', '${pkg}', 'active', now() + interval '20 days', 3), ('${orgB}', '${pkg}', 'active', now() + interval '20 days', 3);
`);

for (const file of [
  "supabase/migrations/0113_smart_access.sql",
  "supabase/migrations/0115_staff_attendance.sql",
  "supabase/migrations/0121_biometric_devices.sql",
  "supabase/migrations/0122_biometric_enrollment_and_commands.sql",
]) {
  await db.exec(readFileSync(file, "utf8"));
}
await db.exec(readFileSync(ADMIN_1034, "utf8"));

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
const checkin = (serial, firmware = null, advance = false) =>
  asService(() => scalar("select public.biometric_device_checkin($1, $2, $3)", [serial, firmware, advance]));

await db.exec(`
  update platform_packages set includes_smart_access = true;
  insert into biometric_integrations(organization_id, configuration_status, is_enabled) values
    ('${orgA}', 'verified', true), ('${orgB}', 'verified', true);
`);
const intA = await scalar("select id from biometric_integrations where organization_id = $1", [orgA]);
const intB = await scalar("select id from biometric_integrations where organization_id = $1", [orgB]);

// A device that exists BEFORE 0123, to prove the backfill.
const legacyDevice = await scalar(
  "insert into biometric_devices(serial, organization_id, integration_id, branch_id, label) values ('LEGACY-1', $1, $2, $3, 'Old') returning id",
  [orgA, intA, branchA1],
);

await db.exec(readFileSync("supabase/migrations/0123_biometric_device_history.sql", "utf8"));
await db.exec(readFileSync(ADMIN_1035, "utf8"));

const history = (orgId = orgA, deviceId = null, limit = 100) =>
  as(admin, () => rows("select * from public.admin_list_biometric_device_history($1, $2, $3)", [orgId, deviceId, limit]));
const adminCall = (sql, values) => as(admin, () => scalar(sql, values));
const link = (serial, org, branch, label, reason) => adminCall("select public.admin_link_biometric_device($1, $2, $3, $4, $5)", [serial, org, branch, label, reason]);

// ── Backfill ──
await test("a device linked before 0123 gets a first history entry", async () => {
  const h = await history(orgA, legacyDevice);
  assert.equal(h.length, 1);
  assert.equal(h[0].event, "linked");
  assert.equal(h[0].reason, "Linked before history was recorded");
  assert.equal(h[0].serial, "LEGACY-1");
  assert.equal(h[0].actor_email, null);
});

// ── Link ──
let deviceId;
await test("linking records who, why and what", async () => {
  deviceId = await link("nyu7252101091", orgA, branchA1, "Front door", "Gym raised a Smart Access request, device handed over");
  const h = (await history(orgA, deviceId))[0];
  assert.equal(h.event, "linked");
  assert.equal(h.serial, "NYU7252101091", "the serial is stored upper-case");
  assert.equal(h.reason, "Gym raised a Smart Access request, device handed over");
  assert.equal(h.actor_email, "admin@myfitdesk.test");
  assert.equal(h.details.label, "Front door");
  assert.equal(h.details.branch_id, branchA1);
});

await test("a link needs a reason, an approved gym and a free serial", async () => {
  await assert.rejects(link("NEW-1", orgA, branchA1, null, ""), /reason is required/);
  await assert.rejects(link("NYU7252101091", orgB, branchB, null, "taken elsewhere"), /already linked to a gym/);
  assert.equal(await scalar("select count(*)::int from biometric_devices where serial = 'NEW-1'"), 0);
});

// ── Edits ──
await test("relabel, move, disable and enable each leave a history entry with from and to", async () => {
  await adminCall("select public.admin_update_biometric_device($1, 'Gate', null, null, 'Renamed for staff')", [deviceId]);
  await adminCall("select public.admin_update_biometric_device($1, null, $2, null, 'Moved to the second branch')", [deviceId, branchA2]);
  await adminCall("select public.admin_update_biometric_device($1, null, null, 'disabled', 'Device is being repaired')", [deviceId]);
  await adminCall("select public.admin_update_biometric_device($1, null, null, 'active', 'Repair finished')", [deviceId]);
  const h = await history(orgA, deviceId);
  assert.deepEqual(h.map((r) => r.event), ["enabled", "disabled", "moved", "relabelled", "linked"], "newest first");
  assert.deepEqual(h[3].details.label, { from: "Front door", to: "Gate" });
  assert.deepEqual(h[2].details.branch_id, { from: branchA1, to: branchA2 });
  assert.deepEqual(h[1].details.status, { from: "active", to: "disabled" });
  assert.equal(h[1].reason, "Device is being repaired");
  await adminCall("select public.admin_update_biometric_device($1, null, $2, null, 'Back to the main branch')", [deviceId, branchA1]);
});

await test("an edit that changes several things is one entry holding all of them", async () => {
  await adminCall("select public.admin_update_biometric_device($1, 'Entrance', null, 'disabled', 'Renamed and paused together')", [deviceId]);
  const h = (await history(orgA, deviceId))[0];
  assert.equal(h.event, "disabled");
  assert.deepEqual(Object.keys(h.details).sort(), ["label", "status"]);
  await adminCall("select public.admin_update_biometric_device($1, null, null, 'active', 'Back in service')", [deviceId]);
});

await test("an edit that changes nothing leaves no entry", async () => {
  const before = (await history(orgA, deviceId)).length;
  await adminCall("select public.admin_update_biometric_device($1, 'Entrance', null, 'active', 'No real change')", [deviceId]);
  assert.equal((await history(orgA, deviceId)).length, before);
});

await test("the device calling in (last seen, firmware, coverage) writes no history", async () => {
  const before = (await history(orgA, deviceId)).length;
  await checkin("NYU7252101091", "ZAM70-Ver3.3.11", true);
  await checkin("NYU7252101091", "ZAM70-Ver3.3.12", true);
  assert.equal((await history(orgA, deviceId)).length, before);
});

// ── Serial changes ──
await test("a serial cannot be changed by an ordinary update, and the gym can never change", async () => {
  await assert.rejects(db.query("update biometric_devices set serial = 'SNEAKY-1' where id = $1", [deviceId]), /only be changed with a reason/);
  await assert.rejects(db.query("update biometric_devices set organization_id = $1 where id = $2", [orgB, deviceId]), /cannot be moved/);
  assert.equal(await scalar("select serial from biometric_devices where id = $1", [deviceId]), "NYU7252101091");
});

await test("changing a serial needs the permission, a reason, a valid and different serial, and one nobody has", async () => {
  await assert.rejects(as(ownerA, () => db.query("select public.admin_change_biometric_device_serial($1, 'X1', 'self service')", [deviceId])), /Not authorized/);
  await assert.rejects(adminCall("select public.admin_change_biometric_device_serial($1, 'NEW-SERIAL-1', '')", [deviceId]), /reason is required/);
  await assert.rejects(adminCall("select public.admin_change_biometric_device_serial($1, 'bad serial!', 'typo fix')", [deviceId]), /exactly as printed/);
  await assert.rejects(adminCall("select public.admin_change_biometric_device_serial($1, 'nyu7252101091', 'same one')", [deviceId]), /already this device/);
  await assert.rejects(adminCall("select public.admin_change_biometric_device_serial($1, 'LEGACY-1', 'collides')", [deviceId]), /already linked to a gym/);
  assert.equal(await scalar("select serial from biometric_devices where id = $1", [deviceId]), "NYU7252101091");
});

await test("a serial change records from and to with the reason, resets what we knew of the unit, and clears an unclaimed entry", async () => {
  await db.query("insert into biometric_unclaimed_devices(serial) values ('NEW-UNIT-9')");
  await db.query("update biometric_devices set last_seen_at = now(), first_seen_at = now(), covered_until = now(), firmware = 'OLD-FW' where id = $1", [deviceId]);
  await adminCall("select public.admin_change_biometric_device_serial($1, ' new-unit-9 ', 'Original unit replaced under warranty, ticket 4471')", [deviceId]);
  const d = (await rows("select * from biometric_devices where id = $1", [deviceId]))[0];
  assert.equal(d.serial, "NEW-UNIT-9");
  assert.equal(d.last_seen_at, null);
  assert.equal(d.first_seen_at, null);
  assert.equal(d.covered_until, null);
  assert.equal(d.firmware, null);
  assert.equal(d.organization_id, orgA, "still the same gym");
  const h = (await history(orgA, deviceId))[0];
  assert.equal(h.event, "serial_changed");
  assert.deepEqual(h.details.serial, { from: "NYU7252101091", to: "NEW-UNIT-9" });
  assert.equal(h.reason, "Original unit replaced under warranty, ticket 4471");
  assert.equal(h.serial, "NEW-UNIT-9", "the entry carries the serial after the change");
  assert.equal(await scalar("select count(*)::int from biometric_unclaimed_devices where serial = 'NEW-UNIT-9'"), 0);
  assert.equal(await scalar("select count(*)::int from admin_audit_log where action = 'smart_access.device_serial_change'"), 1);
});

await test("after a serial change the old serial is a stranger and the new one is the gym's device", async () => {
  assert.equal((await checkin("NYU7252101091")).linked, false);
  const now = await checkin("NEW-UNIT-9");
  assert.equal(now.linked, true);
  assert.equal(now.organization_id, orgA);
  assert.equal(await scalar("select count(*)::int from biometric_unclaimed_devices where serial = 'NYU7252101091'"), 1, "the old serial is now recorded as unclaimed");
});

await test("commands waiting for the old unit are cancelled and the enrollment status goes back", async () => {
  // A member with an enrollment in flight on the old serial.
  await db.query("update biometric_integrations set is_enabled = true where id = $1", [intA]);
  const member = await scalar("insert into members(organization_id, branch_id, first_name, phone_e164) values ($1, $2, 'Asha', '+919800000001') returning id", [orgA, branchA1]);
  await db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1, $2, $3, '1001')", [orgA, member, intA]);
  await db.query("insert into biometric_device_users(organization_id, integration_id, device_serial, enrollment_id) values ($1, $2, 'NEW-UNIT-9', '1001')", [orgA, intA]);
  await db.query("insert into biometric_device_commands(organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text) values ($1,$2,'NEW-UNIT-9','enroll_face','1001',$3,'ENROLL_BIO')", [orgA, intA, member]);
  await db.query("update biometric_enrollment_ids set face_status = 'pending' where enrollment_id = '1001'");
  await adminCall("select public.admin_change_biometric_device_serial($1, 'REPLACEMENT-2', 'Swapped for a new unit')", [deviceId]);
  const cmd = (await rows("select status, result_detail from biometric_device_commands where device_serial = 'NEW-UNIT-9'"))[0];
  assert.equal(cmd.status, "cancelled");
  assert.match(cmd.result_detail, /serial was changed/);
  assert.equal(await scalar("select face_status from biometric_enrollment_ids where enrollment_id = '1001'"), "none");
});

await test("a change made directly in the database is still recorded, marked as having no reason", async () => {
  await db.query("update biometric_devices set label = 'Edited in the SQL Editor' where id = $1", [deviceId]);
  const h = (await history(orgA, deviceId))[0];
  assert.equal(h.event, "relabelled");
  assert.match(h.reason, /no reason recorded/);
  assert.equal(h.actor_email, null);
});

// ── Unlink ──
await test("unlinking records why, and the history outlives the device", async () => {
  await adminCall("select public.admin_unlink_biometric_device($1, 'Gym returned the device')", [deviceId]);
  assert.equal(await scalar("select count(*)::int from biometric_devices where id = $1", [deviceId]), 0);
  const h = await history(orgA, deviceId);
  assert.equal(h[0].event, "unlinked");
  assert.equal(h[0].reason, "Gym returned the device");
  assert.equal(h[0].details.serial, "REPLACEMENT-2");
  assert.ok(h.length >= 8, `the whole life of the device is still there (${h.length} entries)`);
  assert.deepEqual(h.map((r) => r.event).slice(-1), ["linked"]);
});

// ── Reading ──
await test("history is per gym, newest first, limited, and filterable by device", async () => {
  const other = await link("OTHER-GYM-1", orgB, branchB, null, "Gym B device");
  const a = await history(orgA);
  assert.ok(a.every((r) => r.device_id !== other), "another gym's device never appears");
  assert.ok(a.some((r) => r.device_id === legacyDevice) && a.some((r) => r.device_id === deviceId), "all of the gym's devices appear");
  for (let i = 1; i < a.length; i++) assert.ok(new Date(a[i - 1].at) >= new Date(a[i].at), "newest first");
  assert.equal((await history(orgA, null, 2)).length, 2);
  assert.equal((await history(orgB)).length, 1);
  assert.equal((await history(orgA, other)).length, 0, "filtering by another gym's device returns nothing");
});

await test("only a platform admin can read history; gym users and anon cannot touch the table", async () => {
  await assert.rejects(as(ownerA, () => db.query("select * from public.admin_list_biometric_device_history($1)", [orgA])), /Not authorized/);
  await assert.rejects(as(ownerA, () => db.query("select * from biometric_device_history")), /permission denied/);
  await assert.rejects(as(ownerA, () => db.query("insert into biometric_device_history(organization_id, device_id, serial, event, reason) values ($1, $2, 'X', 'linked', 'forged')", [orgA, legacyDevice])), /permission denied/);
});

// ── Paste-ready scripts ──
await test("the combined script re-applies cleanly and keeps the history", async () => {
  const before = await scalar("select count(*)::int from biometric_device_history");
  const combined = readFileSync("supabase/apply/0123_combined.sql", "utf8");
  await db.exec(combined);
  await db.exec(combined);
  assert.equal(await scalar("select count(*)::int from biometric_device_history"), before);
  assert.equal(await scalar("select count(*)::int from pg_trigger where tgname = 'biometric_devices_history'"), 1);
});

const verifySql = readFileSync("supabase/apply/0123_verify.sql", "utf8");
await test("verify script: every check passes on the final schema", async () => {
  const failed = (await db.query(verifySql)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name);
  assert.deepEqual(failed, []);
});
await test("verify script: reports FAIL for what is missing, instead of erroring", async () => {
  const fresh = new PGlite();
  await fresh.exec("create schema app; create table public.organizations(id uuid primary key);");
  const result = (await fresh.query(verifySql)).rows;
  assert.ok(result.length >= 10);
  assert.ok(result.every((r) => r.result === "FAIL"));
});

console.log(`\n${checks} checks passed`);
