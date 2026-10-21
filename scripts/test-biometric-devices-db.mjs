// Migration 0121 (biometric device registry) and AdminMyFitdesk 1034 against a
// real Postgres (PGlite), with RLS exercised through `set role authenticated`
// — never as the superuser that would bypass it. Run: node scripts/test-biometric-devices-db.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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
const orgC = "c0000000-0000-4000-8000-000000000001"; // no integration yet
const branchA1 = "a0000000-0000-4000-8000-0000000000b1";
const branchA2 = "a0000000-0000-4000-8000-0000000000b2";
const branchB = "b0000000-0000-4000-8000-0000000000b1";
const branchC = "c0000000-0000-4000-8000-0000000000b1";
const ownerA = "a0000000-0000-4000-8000-0000000000f1";
const staffA = "a0000000-0000-4000-8000-0000000000f2";
const ownerB = "b0000000-0000-4000-8000-0000000000f1";
const admin = "d0000000-0000-4000-8000-0000000000f1";
const pkgSmart = "e0000000-0000-4000-8000-000000000001";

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
  create table public.staff_memberships(user_id uuid, organization_id uuid, role text, branch_id uuid);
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
`);

await db.exec(`
  insert into auth.users values ('${ownerA}'), ('${staffA}'), ('${ownerB}'), ('${admin}');
  insert into organizations values ('${orgA}', 'Gym A'), ('${orgB}', 'Gym B'), ('${orgC}', 'Gym C');
  insert into branches(id, organization_id, timezone, name) values
    ('${branchA1}', '${orgA}', 'Asia/Kolkata', 'Main'), ('${branchA2}', '${orgA}', 'Asia/Dubai', 'Dubai'),
    ('${branchB}', '${orgB}', 'Asia/Kolkata', 'B main'), ('${branchC}', '${orgC}', 'Asia/Kolkata', 'C main');
  insert into staff_memberships values
    ('${ownerA}', '${orgA}', 'owner', null), ('${staffA}', '${orgA}', 'staff', '${branchA1}'),
    ('${ownerB}', '${orgB}', 'owner', null);
  insert into platform_packages values ('${pkgSmart}', 'smart');
  insert into organization_subscriptions values
    ('${orgA}', '${pkgSmart}', 'active', now() + interval '20 days', 3),
    ('${orgB}', '${pkgSmart}', 'active', now() + interval '20 days', 3);
`);

await db.exec(readFileSync("supabase/migrations/0113_smart_access.sql", "utf8"));
await db.exec(readFileSync("supabase/migrations/0121_biometric_devices.sql", "utf8"));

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

// Gym A: package includes Smart Access, integration enabled + verified.
await db.exec(`
  update platform_packages set includes_smart_access = true;
  insert into biometric_integrations(organization_id, configuration_status, is_enabled) values ('${orgA}', 'verified', true);
  insert into biometric_integrations(organization_id, configuration_status, is_enabled) values ('${orgB}', 'pending_setup', false);
`);
const integrationA = await scalar("select id from biometric_integrations where organization_id = $1", [orgA]);

// ── The receiver's call ──
await test("checkin is closed to everyone but the service role", async () => {
  await assert.rejects(db.query("select public.biometric_device_checkin('NYU1', null, false)"), /Not authorized/);
  await assert.rejects(as(ownerA, () => db.query("select public.biometric_device_checkin('NYU1', null, false)")), /permission denied|Not authorized/);
});

await test("checkin rejects a malformed serial", async () => {
  await assert.rejects(checkin("bad serial!"), /Invalid device serial/);
  await assert.rejects(checkin(""), /Invalid device serial/);
});

await test("an unknown serial is recorded as unclaimed and not linked", async () => {
  const first = await checkin("nyu7252101091", "ZAM70-Ver3.3.11");
  assert.equal(first.linked, false);
  const row = (await rows("select * from biometric_unclaimed_devices"))[0];
  assert.equal(row.serial, "NYU7252101091", "serial is normalised to upper case");
  assert.equal(row.firmware, "ZAM70-Ver3.3.11");
  await checkin("NYU7252101091");
  assert.equal(await scalar("select count(*)::int from biometric_unclaimed_devices"), 1, "same serial is not duplicated");
});

await test("unclaimed serials stop being recorded after 500 distinct ones", async () => {
  await db.exec(`insert into biometric_unclaimed_devices(serial) select 'FILL' || g from generate_series(1, 499) g`);
  await checkin("ONE-TOO-MANY");
  assert.equal(await scalar("select count(*)::int from biometric_unclaimed_devices"), 500);
  assert.equal((await checkin("ONE-TOO-MANY")).linked, false, "still answers, just doesn't record");
  await db.exec("delete from biometric_unclaimed_devices where serial like 'FILL%'");
});

await test("gym users and anon can read neither unclaimed devices nor write devices", async () => {
  await assert.rejects(as(ownerA, () => db.query("select * from biometric_unclaimed_devices")), /permission denied/);
  await assert.rejects(
    as(ownerA, () => db.query("insert into biometric_devices(serial, organization_id, integration_id, branch_id) values ('X1', $1, $2, $3)", [orgA, integrationA, branchA1])),
    /permission denied/,
  );
});

await test("the paste-ready combined script re-applies cleanly and keeps data", async () => {
  const before = await scalar("select count(*)::int from biometric_unclaimed_devices");
  const combined = readFileSync("supabase/apply/0121_combined.sql", "utf8");
  await db.exec(combined);
  await db.exec(combined);
  assert.equal(await scalar("select count(*)::int from biometric_unclaimed_devices"), before);
  assert.equal(await scalar("select count(*)::int from pg_policies where tablename = 'biometric_devices'"), 1);
});

// ── Platform-admin functions (1034) ──
const adminPath = "../AdminMyFitdesk/supabase/migrations/1034_biometric_devices_admin.sql";
const haveAdmin = existsSync(adminPath);
let deviceA;

if (haveAdmin) {
  await db.exec(`
    create table public.admin_audit_log(id bigserial primary key, admin_id uuid, action text, target_organization_id uuid, detail jsonb, at timestamptz default now());
    create function app.has_platform_permission(p text) returns boolean language sql stable as
      $$ select auth.uid() = '${admin}'::uuid $$;
    create function app.require_reason(p text) returns text language plpgsql immutable as
      $$ begin if p is null or char_length(btrim(p)) < 3 then raise exception 'A reason is required' using errcode='22023'; end if; return btrim(p); end $$;
    create function app.log_admin_action(a text, o uuid, et text, ei text, ov jsonb, nv jsonb, r text, x jsonb default '{}')
      returns void language sql as $$ insert into public.admin_audit_log(admin_id, action, target_organization_id, detail)
      values (auth.uid(), a, o, jsonb_build_object('reason', r) || coalesce(x, '{}')) $$;
  `);
  await db.exec(readFileSync(adminPath, "utf8"));

  await test("admin: a gym owner cannot link, list or unlink devices", async () => {
    await assert.rejects(as(ownerA, () => db.query("select public.admin_link_biometric_device('NYU7252101091', $1, $2, 'mine', 'self link')", [orgA, branchA1])), /Not authorized/);
    await assert.rejects(as(ownerA, () => db.query("select * from public.admin_list_unclaimed_biometric_devices()")), /Not authorized/);
    await assert.rejects(as(ownerA, () => db.query("select * from public.admin_list_biometric_devices()")), /Not authorized/);
  });

  await test("admin: the unclaimed list shows the serial that called in", async () => {
    const list = await as(admin, () => rows("select * from public.admin_list_unclaimed_biometric_devices()"));
    assert.deepEqual(list.map((r) => r.serial), ["NYU7252101091"]);
  });

  await test("admin: linking needs a reason, an integration and a branch of the same gym", async () => {
    await assert.rejects(as(admin, () => db.query("select public.admin_link_biometric_device('NYU7252101091', $1, $2, null, '')", [orgA, branchA1])), /reason is required/);
    await assert.rejects(as(admin, () => db.query("select public.admin_link_biometric_device('NYU7252101091', $1, $2, null, 'link it')", [orgC, branchC])), /Approve this gym/);
    await assert.rejects(as(admin, () => db.query("select public.admin_link_biometric_device('NYU7252101091', $1, $2, null, 'link it')", [orgA, branchB])), /does not belong to this gym/);
    await assert.rejects(as(admin, () => db.query("select public.admin_link_biometric_device('not a serial', $1, $2, null, 'link it')", [orgA, branchA1])), /serial exactly/);
    assert.equal(await scalar("select count(*)::int from biometric_devices"), 0);
  });

  await test("admin: link succeeds, clears the unclaimed row, audits, and refuses a second claim", async () => {
    deviceA = await as(admin, () => scalar("select public.admin_link_biometric_device(' nyu7252101091 ', $1, $2, 'Front door', 'Test device')", [orgA, branchA1]));
    const dev = (await rows("select * from biometric_devices"))[0];
    assert.equal(dev.serial, "NYU7252101091");
    assert.equal(dev.label, "Front door");
    assert.equal(dev.status, "active");
    assert.equal(await scalar("select count(*)::int from biometric_unclaimed_devices"), 0);
    assert.equal(await scalar("select count(*)::int from admin_audit_log where action = 'smart_access.device_link'"), 1);
    await assert.rejects(as(admin, () => db.query("select public.admin_link_biometric_device('NYU7252101091', $1, $2, null, 'again')", [orgB, branchB])), /already linked/);
  });
} else {
  // 1034 lives in the other repo; link directly so the 0121 behaviour is still covered.
  deviceA = await scalar(
    "insert into biometric_devices(serial, organization_id, integration_id, branch_id, label) values ('NYU7252101091', $1, $2, $3, 'Front door') returning id",
    [orgA, integrationA, branchA1],
  );
  await db.exec("delete from biometric_unclaimed_devices");
}

// ── Linked device behaviour ──
await test("a linked device reports its gym, branch timezone and that it may ingest", async () => {
  const result = await checkin("NYU7252101091", "ZAM70-Ver3.3.11");
  assert.equal(result.linked, true);
  assert.equal(result.organization_id, orgA);
  assert.equal(result.integration_id, integrationA);
  assert.equal(result.timezone, "Asia/Kolkata");
  assert.equal(result.active, true);
  const dev = (await rows("select * from biometric_devices where id = $1", [deviceA]))[0];
  assert.ok(dev.first_seen_at && dev.last_seen_at);
  assert.equal(dev.firmware, "ZAM70-Ver3.3.11");
});

await test("the device is not active when disabled, when the integration is off or the gym is not entitled", async () => {
  await db.query("update biometric_devices set status = 'disabled' where id = $1", [deviceA]);
  assert.equal((await checkin("NYU7252101091")).active, false);
  await db.query("update biometric_devices set status = 'active' where id = $1", [deviceA]);
  assert.equal((await checkin("NYU7252101091")).active, true);
  await db.query("update biometric_integrations set is_enabled = false where id = $1", [integrationA]);
  assert.equal((await checkin("NYU7252101091")).active, false);
  await db.query("update biometric_integrations set is_enabled = true, configuration_status = 'connected' where id = $1", [integrationA]);
  assert.equal((await checkin("NYU7252101091")).active, false, "connected is not verified");
  await db.query("update biometric_integrations set configuration_status = 'verified' where id = $1", [integrationA]);
  await db.query("update platform_packages set includes_smart_access = false");
  assert.equal((await checkin("NYU7252101091")).active, false, "package no longer includes it");
  await db.query("update platform_packages set includes_smart_access = true");
  assert.equal((await checkin("NYU7252101091")).active, true);
});

await test("the branch decides the timezone", async () => {
  await db.query("update biometric_devices set branch_id = $1 where id = $2", [branchA2, deviceA]);
  assert.equal((await checkin("NYU7252101091")).timezone, "Asia/Dubai");
  await db.query("update biometric_devices set branch_id = $1 where id = $2", [branchA1, deviceA]);
});

await test("device keys are immutable: no moving a device to another gym or serial", async () => {
  await assert.rejects(db.query("update biometric_devices set organization_id = $1 where id = $2", [orgB, deviceA]), /cannot be moved/);
  await assert.rejects(db.query("update biometric_devices set serial = 'OTHER1' where id = $1", [deviceA]), /cannot be moved/);
});

await test("a device in another gym's branch is impossible (composite FK)", async () => {
  await assert.rejects(
    db.query("insert into biometric_devices(serial, organization_id, integration_id, branch_id) values ('X2', $1, $2, $3)", [orgA, integrationA, branchB]),
    /violates foreign key/,
  );
  await assert.rejects(
    db.query("insert into biometric_devices(serial, organization_id, integration_id, branch_id) values ('X3', $1, $2, $3)", [orgB, integrationA, branchB]),
    /violates foreign key/,
  );
});

await test("RLS: only the gym owner reads its devices, and only while Smart Access is active", async () => {
  assert.equal((await as(ownerA, () => rows("select * from biometric_devices"))).length, 1);
  assert.equal((await as(staffA, () => rows("select * from biometric_devices"))).length, 0, "staff cannot see serials");
  assert.equal((await as(ownerB, () => rows("select * from biometric_devices"))).length, 0, "another gym sees nothing");
  await db.query("update biometric_integrations set is_enabled = false where id = $1", [integrationA]);
  assert.equal((await as(ownerA, () => rows("select * from biometric_devices"))).length, 0, "hidden when not active");
  await db.query("update biometric_integrations set is_enabled = true where id = $1", [integrationA]);
});

// ── Coverage across several devices ──
await test("coverage: a poll advances only that device; the gym value waits for the slowest active device", async () => {
  await db.query("update biometric_integrations set last_successful_sync_at = null where id = $1", [integrationA]);
  await db.query("update biometric_devices set covered_until = null where id = $1", [deviceA]);
  const second = await scalar(
    "insert into biometric_devices(serial, organization_id, integration_id, branch_id) values ('SECOND1', $1, $2, $3) returning id",
    [orgA, integrationA, branchA2],
  );

  await checkin("NYU7252101091", null, true);
  const d1 = await scalar("select covered_until from biometric_devices where id = $1", [deviceA]);
  assert.ok(d1, "device 1 advanced");
  assert.equal(await scalar("select last_successful_sync_at from biometric_integrations where id = $1", [integrationA]), null,
    "the second device has never reported, so the gym is not covered");

  await checkin("SECOND1", null, true);
  const gym = await scalar("select last_successful_sync_at from biometric_integrations where id = $1", [integrationA]);
  assert.ok(gym, "both devices reported, the gym value is set");
  const slowest = await scalar("select least((select covered_until from biometric_devices where id = $1), (select covered_until from biometric_devices where id = $2))", [deviceA, second]);
  assert.equal(new Date(gym).getTime(), new Date(slowest).getTime(), "equals the slowest device");

  await db.query("delete from biometric_devices where id = $1", [second]);
});

await test("coverage: lags now by about two minutes, is monotonic and throttled to 10-minute steps", async () => {
  await db.query("update biometric_devices set covered_until = null where id = $1", [deviceA]);
  await db.query("update biometric_integrations set last_successful_sync_at = now() - interval '6 hours' where id = $1", [integrationA]);
  await checkin("NYU7252101091", null, true);
  const lag = Number(await scalar("select extract(epoch from now() - covered_until) from biometric_devices where id = $1", [deviceA]));
  assert.ok(lag >= 110 && lag <= 130, `lag was ${lag}s`);
  const gym = new Date(await scalar("select last_successful_sync_at from biometric_integrations where id = $1", [integrationA]));
  assert.ok(Date.now() - gym.getTime() < 5 * 60 * 1000, "moved forward from 6 hours ago");

  const before = await scalar("select last_successful_sync_at from biometric_integrations where id = $1", [integrationA]);
  await db.query("update biometric_devices set covered_until = now() - interval '4 minutes' where id = $1", [deviceA]);
  await checkin("NYU7252101091", null, true);
  assert.equal((await scalar("select last_successful_sync_at from biometric_integrations where id = $1", [integrationA])).toString(), before.toString(),
    "less than 10 minutes of progress does not touch the integration row");

  await db.query("update biometric_integrations set last_successful_sync_at = now() + interval '1 hour' where id = $1", [integrationA]);
  await db.query("update biometric_devices set covered_until = now() - interval '4 minutes' where id = $1", [deviceA]);
  const future = await scalar("select last_successful_sync_at from biometric_integrations where id = $1", [integrationA]);
  await checkin("NYU7252101091", null, true);
  assert.equal((await scalar("select last_successful_sync_at from biometric_integrations where id = $1", [integrationA])).toString(), future.toString(), "never moves backwards");
});

await test("coverage: a plain upload check-in and an inactive device never advance coverage", async () => {
  await db.query("update biometric_devices set covered_until = null where id = $1", [deviceA]);
  await checkin("NYU7252101091", null, false);
  assert.equal(await scalar("select covered_until from biometric_devices where id = $1", [deviceA]), null);
  await db.query("update biometric_devices set status = 'disabled' where id = $1", [deviceA]);
  await checkin("NYU7252101091", null, true);
  assert.equal(await scalar("select covered_until from biometric_devices where id = $1", [deviceA]), null);
  await db.query("update biometric_devices set status = 'active' where id = $1", [deviceA]);
});

// ── Audit noise ──
await test("polling writes no audit rows; relabelling and coverage-free changes do", async () => {
  await db.query("delete from audit_log");
  await db.query("update biometric_devices set last_seen_at = now() - interval '5 minutes', covered_until = null where id = $1", [deviceA]);
  await db.query("update biometric_integrations set last_successful_sync_at = now() - interval '6 hours', last_event_received_at = now() where id = $1", [integrationA]);
  await checkin("NYU7252101091", "FW-NEW", true);
  await checkin("NYU7252101091", "FW-NEW", true);
  assert.equal(await scalar("select count(*)::int from audit_log"), 0, "heartbeat, firmware and coverage are not audited");
  await db.query("update biometric_devices set label = 'Renamed' where id = $1", [deviceA]);
  assert.equal(await scalar("select count(*)::int from audit_log where table_name = 'biometric_devices'"), 1);
  await db.query("update biometric_integrations set configuration_status = 'connected' where id = $1", [integrationA]);
  assert.equal(await scalar("select count(*)::int from audit_log where table_name = 'biometric_integrations'"), 1, "a real status change is still audited");
  await db.query("update biometric_integrations set configuration_status = 'verified' where id = $1", [integrationA]);
});

// ── Punch ingestion through a linked device ──
await test("an active device's punches ingest with device_id = serial and dedupe on a replay", async () => {
  const member = await scalar("insert into members(organization_id, branch_id, first_name, phone_e164) values ($1, $2, 'Asha', '+919800000001') returning id", [orgA, branchA1]);
  await db.query("insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1, $2, $3, '9001')", [orgA, member, integrationA]);
  const events = JSON.stringify([{ enrollment_id: "9001", timestamp: "2026-10-21T18:37:21+05:30", type: "unknown", device_id: "NYU7252101091" }]);
  const first = await asService(() => scalar("select public.ingest_biometric_attendance($1, $2::jsonb, null)", [integrationA, events]));
  assert.equal(first.accepted, 1);
  const replay = await asService(() => scalar("select public.ingest_biometric_attendance($1, $2::jsonb, null)", [integrationA, events]));
  assert.equal(replay.duplicates, 1);
  assert.equal(await scalar("select device_id from member_attendance_events"), "NYU7252101091");
});

// ── Unlink ──
if (haveAdmin) {
  await test("admin: update relabels/disables, unlink returns the serial to unknown", async () => {
    await as(admin, () => db.query("select public.admin_update_biometric_device($1, 'Gate', null, 'disabled', 'pause it')", [deviceA]));
    const dev = (await rows("select * from biometric_devices where id = $1", [deviceA]))[0];
    assert.equal(dev.label, "Gate");
    assert.equal(dev.status, "disabled");
    await assert.rejects(as(admin, () => db.query("select public.admin_update_biometric_device($1, null, $2, null, 'bad move')", [deviceA, branchB])), /does not belong/);
    const listed = await as(admin, () => rows("select * from public.admin_list_biometric_devices($1)", [orgA]));
    assert.equal(listed.length, 1);
    assert.equal(listed[0].gym_name, "Gym A");

    await assert.rejects(as(ownerA, () => db.query("select public.admin_unlink_biometric_device($1, 'self unlink')", [deviceA])), /Not authorized/);
    await as(admin, () => db.query("select public.admin_unlink_biometric_device($1, 'moved gym')", [deviceA]));
    assert.equal(await scalar("select count(*)::int from biometric_devices"), 0);
    assert.equal((await checkin("NYU7252101091")).linked, false);
    assert.equal(await scalar("select count(*)::int from biometric_unclaimed_devices where serial = 'NYU7252101091'"), 1);
    assert.equal(await scalar("select count(*)::int from member_attendance_events"), 1, "stored punches are untouched");
  });
}

// ── supabase/apply/0121_verify.sql ──
const verifySql = readFileSync("supabase/apply/0121_verify.sql", "utf8");
await test("verify script: every check passes on the final schema", async () => {
  const failed = (await db.query(verifySql)).rows.filter((r) => r.result !== "PASS").map((r) => r.check_name);
  const expected = haveAdmin ? [] : ["admin device functions exist", "admin device functions are closed to anon"];
  assert.deepEqual(failed.sort(), expected.sort());
});

await test("verify script: reports FAIL for what is missing, instead of erroring", async () => {
  const fresh = new PGlite();
  await fresh.exec("create schema app; create table public.dummy(id int);");
  const result = (await fresh.query(verifySql)).rows;
  assert.ok(result.length >= 15);
  assert.ok(result.every((r) => r.result === "FAIL"));
});

console.log(`\n${checks} checks passed`);
