// Checks both migrations in local Postgres. No terminal or hosted database is used.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const migrations = new URL("../supabase/migrations/", import.meta.url);
const sql = (file) => readFileSync(new URL(file, migrations), "utf8");
const original = sql("0166_explicit_device_model_and_x990_expiry.sql");
const dispatcher = sql("0161_staff_door_enrollment.sql");
const definition = (source, name, end = "$$;") => {
  const start = source.indexOf(`create or replace function ${name}(`);
  const finish = source.indexOf(end, start);
  assert.ok(start >= 0 && finish > start, name);
  return source.slice(start, finish + end.length);
};
const db = new PGlite();
const value = async (query, params = []) => (await db.query(query, params)).rows[0]?.value ?? null;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [org, branch, otherBranch, tester, other, outsider, terminal, peer, mismatch, legacy, ac, unknown] =
  Array.from({ length: 12 }, (_, index) => id(index + 1));

try {
  await db.exec(`
    create schema app;
    create schema auth;
    create role anon; create role authenticated; create role service_role;
    create table public.organizations(id uuid primary key, name text);
    create table public.branches(id uuid primary key, organization_id uuid, name text);
    create table public.members(id uuid primary key, organization_id uuid, branch_id uuid, member_code text, deleted_at timestamptz);
    create table public.biometric_devices(id uuid primary key, serial text, device_model text, firmware text,
      push_dialect text, status text default 'active', organization_id uuid, branch_id uuid, label text,
      validity_command_profile text, validity_profile_verified_at timestamptz, writes_quarantined_at timestamptz);
    create table public.biometric_device_enrollments(device_id uuid, member_id uuid, enrollment_id text,
      enabled boolean default true, is_present boolean default true, validity_confirmed_at timestamptz,
      confirmed_validity_revision integer);
    create table public.biometric_device_commands(device_serial text, organization_id uuid, member_id uuid,
      enrollment_id text, kind text, status text default 'queued', completed_at timestamptz, result_detail text);
    create table app.biometric_device_models(model_key text primary key);
    create table app.k90_fingerprint_relays(device_id uuid, enabled_at timestamptz);
    create table app.test_audit(action text not null);
    create function app.has_platform_permission(text) returns boolean language sql stable as
      $$ select coalesce(current_setting('test.permission', true), '') in ($1, 'all') $$;
    create function app.require_reason(text) returns text language plpgsql as $$
      begin
        if nullif(btrim($1), '') is null then raise exception 'Enter a reason'; end if;
        return btrim($1);
      end $$;
    create function app.log_admin_action(text,uuid,text,text,jsonb,jsonb,text,jsonb default '{}'::jsonb) returns void language sql as
      $$ insert into app.test_audit values ($1) $$;
    create function app.smart_access_active(uuid) returns boolean language sql as $$ select true $$;
    create function app.biometric_credential_of(text) returns text language sql as $$ select null::text $$;
    create function app.biometric_revert_device_credential(uuid,text,text) returns void language sql as $$ select $$;
    create function app.biometric_validity_text(text,date,date,text) returns text language sql as $$ select 'StartTime=' || $2 $$;
    create function app.biometric_upsert_text(text,text,text,uuid) returns text language sql as $$ select 'legacy:' || $1 $$;
    create function app.biometric_command_text_for(text,text,text,text) returns text language sql as
      $$ select 'DATA UPDATE USERINFO PIN=' || $3 $$;
    create function app.member_door_window(uuid) returns table(start_date date, end_date date) language sql as
      $$ select date '2026-11-01', date '2026-11-30' $$;
    insert into public.organizations values ('${org}', 'Gym');
    insert into public.branches values ('${branch}', '${org}', 'Main'), ('${otherBranch}', '${org}', 'Other');
    insert into public.members values
      ('${tester}', '${org}', '${branch}', 'TST01', null),
      ('${other}', '${org}', '${branch}', 'TST02', null),
      ('${outsider}', '${org}', '${otherBranch}', 'TST03', null);
    insert into app.biometric_device_models values ('Test T&A'), ('Test AC'), ('Unverified AC'), ('eSSL AIFace Orcus');
    insert into public.biometric_devices(id, serial, device_model, firmware, push_dialect, organization_id, branch_id)
      values ('${legacy}', 'LEGACY', 'eSSL AIFace Orcus', 'fw-old', 'acc', '${org}', '${branch}');
  `);

  // Apply the real function definitions whose existing inventory and queue rules
  // the new migration modifies. The fixture omits the wider enrollment schema.
  for (const name of ["biometric_validity_supported", "biometric_x990_datetime",
    "biometric_validity_text_for", "biometric_upsert_text_for_device", "queue_member_validity",
    "reconcile_biometric_validity"]) {
    await db.exec(definition(original, `app.${name}`));
  }
  await db.exec(definition(dispatcher, "public.claim_next_biometric_command", "$function$;"));
  await db.exec(sql("0189_biometric_firmware_workflows.sql"));
  // The full queue runner depends on the broader schema. Its actual patched
  // definition is asserted separately from the admin and profile behavior.
  const queueDefinition = await value("select pg_get_functiondef('app.queue_member_validity(uuid,text)'::regprocedure) as value");
  const claimDefinition = await value("select pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) as value");
  assert.match(queueDefinition, /biometric_member_workflow\(x.id, m.id\)/);
  assert.match(claimDefinition, /biometric_workflow_allows_write\(v_dev.id, member_id\)/);
  await db.exec(`create or replace function app.queue_member_validity(p_member_id uuid,p_serial text default null)
    returns integer language sql as $$ select 0 $$;`);
  await db.exec(readFileSync(new URL("../../AdminMyFitdesk/supabase/migrations/1046_admin_biometric_firmware_workflows.sql", import.meta.url), "utf8"));
  await db.exec(`
    insert into public.biometric_devices(id, serial, device_model, firmware, push_dialect, organization_id, branch_id) values
      ('${terminal}', 'TRIAL', 'Test T&A', 'fw-1', 'tna', '${org}', '${branch}'),
      ('${peer}', 'PEER', 'Test T&A', 'fw-1', 'tna', '${org}', '${branch}'),
      ('${mismatch}', 'OTHER-FW', 'Test T&A', 'fw-2', 'tna', '${org}', '${branch}'),
      ('${ac}', 'AC-TEST', 'Test AC', 'fw-x', 'acc', '${org}', '${branch}'),
      ('${unknown}', 'AC-UNKNOWN', 'Unverified AC', 'fw-y', 'acc', '${org}', '${branch}');
    insert into public.biometric_device_enrollments(device_id,member_id,enrollment_id) values
      ('${terminal}', '${tester}', 'TST01');
    set role authenticated;
  `);

  const start = (device, model, firmware, code, workflow) => value(
    "select public.admin_start_biometric_firmware_trial($1,$2,$3,$4,$5,'Physical lifecycle trial') as value",
    [device, model, firmware, code, workflow],
  );
  const finish = (trial, verify, confirmed) => value(
    "select public.admin_finish_biometric_firmware_trial($1,$2,$3,'Physical checks witnessed') as value",
    [trial, verify, confirmed],
  );
  await assert.rejects(start(terminal, "Test T&A", "fw-1", "TST01", "tna_expires_v1"), /Not authorized/);
  await assert.rejects(db.exec("select * from app.biometric_firmware_workflows"), /permission denied/);
  await db.exec("set test.permission = 'all'");
  await assert.rejects(start(terminal, "Test T&A", "fw-1", "TST03", "tna_expires_v1"), /terminal’s branch/);
  await assert.rejects(start(terminal, "Test T&A", "fw-1", "TST01", "acc"), /detected mode/);
  await db.exec("reset role");
  await db.query("insert into public.biometric_device_enrollments(device_id,member_id,enrollment_id) values ($1,$2,'TST02')", [terminal, other]);
  await db.exec("set role authenticated");
  await assert.rejects(start(terminal, "Test T&A", "fw-1", "TST01", "tna_expires_v1"), /without other linked members/);
  await db.exec("reset role");
  await db.query("delete from public.biometric_device_enrollments where member_id = $1", [other]);
  await db.exec("set role authenticated");
  const trial = await start(terminal, "Test T&A", "fw-1", "TST01", "tna_expires_v1");
  const admin = await value("select public.admin_biometric_firmware_workflows() as value");
  assert.equal(admin.devices.length, 6);
  assert.equal(admin.workflows.find((workflow) => workflow.id === trial)?.memberCode, "TST01");
  assert.equal(admin.workflows.find((workflow) => workflow.id === trial)?.current, true);
  await assert.rejects(finish(trial, true, false), /Confirm the physical checks/);

  await db.exec("reset role");
  const active = (device, member) => value("select app.biometric_member_workflow($1,$2) as value", [device, member]);
  assert.equal(await active(terminal, tester), "tna_expires_v1");
  assert.equal(await active(terminal, other), null);
  assert.equal(await active(peer, tester), null);
  assert.equal(await active(legacy, other), "acc");
  assert.equal(await active(unknown, other), null);
  const dates = await value("select app.biometric_upsert_text_for_device($1,'TST01','Test member',$2) as value", [terminal, tester]);
  assert.match(dates, /Expires=1\s+StartDatetime=2026-11-01 00:00:00\s+EndDatetime=2026-11-30 23:59:59/);
  const validityText = "select app.biometric_validity_text_for($1,$2,date '2026-11-01',date '2026-11-30') as value";
  assert.match(await value(validityText, [terminal, "TST01"]), /Expires=1\s+StartDatetime=/);
  await assert.rejects(value(validityText, [terminal, "TST02"]), /Validity updates are not verified/);
  const write = (member) => db.query(
    "insert into public.biometric_device_commands(device_serial,organization_id,member_id,enrollment_id,kind) values ('TRIAL',$1,$2,'TST01','authorize_user')",
    [org, member],
  );
  await write(tester);
  await assert.rejects(write(other), /needs a verified workflow or a trial/);
  await db.query("update public.biometric_devices set firmware = 'fw-changed' where id = $1", [terminal]);
  assert.equal(await active(terminal, tester), null);
  await db.exec("set role authenticated");
  await assert.rejects(finish(trial, true, true), /terminal or firmware changed/);
  await db.exec("reset role");
  await db.query("update public.biometric_devices set firmware = 'fw-1' where id = $1", [terminal]);
  await db.exec("delete from public.biometric_device_commands; set role authenticated");
  await finish(trial, true, true);
  await db.exec("reset role");
  assert.equal(await active(terminal, other), "tna_expires_v1");
  assert.equal(await active(peer, other), "tna_expires_v1");
  assert.equal(await active(mismatch, other), null);

  await db.exec("set role authenticated");
  const acTrial = await start(ac, "Test AC", "fw-x", "TST02", "acc");
  await db.exec("reset role");
  assert.equal(await active(ac, other), "acc");
  assert.equal(await active(ac, tester), null);
  await db.query("insert into public.biometric_device_commands(device_serial,organization_id,member_id,kind) values ('AC-TEST',$1,$2,'enroll_card')", [org, other]);
  await db.exec("set role authenticated");
  await finish(acTrial, false, true);
  await db.exec("reset role");
  assert.equal(await active(ac, other), null);
  assert.equal(await value("select status as value from public.biometric_device_commands where device_serial = 'AC-TEST'"), "cancelled");
  assert.equal(await value("select count(*)::int as value from app.test_audit"), 4);
  console.log("Firmware trial permission, scope, expiry commands, exact firmware, verification and cancellation passed.");
} finally {
  await db.close();
}
