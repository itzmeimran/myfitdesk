// Migration 0113 (Smart Access) against a real Postgres (PGlite), with RLS
// exercised through `set role authenticated` — never as the superuser that
// would bypass it. Run: node scripts/test-smart-access-db.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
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
const trainerA = "a0000000-0000-4000-8000-0000000000f3";
const ownerB = "b0000000-0000-4000-8000-0000000000f1";
const pkgRegular = "c0000000-0000-4000-8000-000000000001";
const pkgSmart = "c0000000-0000-4000-8000-000000000002";

await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth; create schema app;
  grant usage on schema auth, app, public to authenticated, service_role;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user_id', true), '')::uuid $$;
  create function app.is_service_role() returns boolean language sql stable as $$ select coalesce(current_setting('test.service', true), '') = 'yes' $$;
  create function app.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
  create table public.organizations(id uuid primary key, name text);
  create table public.branches(id uuid primary key, organization_id uuid not null references organizations(id));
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
  alter table public.members enable row level security; alter table public.members force row level security;
  create policy members_select on members for select to authenticated
    using (organization_id = any (app.current_user_org_ids()) and branch_id = any (app.current_user_branch_ids()));
  create policy members_insert on members for insert to authenticated
    with check (organization_id = any (app.current_user_org_ids()) and branch_id = any (app.current_user_branch_ids())
                and app.is_owner_or_staff(organization_id));
  grant select, insert on public.members to authenticated;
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
  insert into auth.users values ('${ownerA}'), ('${staffA1}'), ('${trainerA}'), ('${ownerB}');
  insert into organizations values ('${orgA}', 'Gym A'), ('${orgB}', 'Gym B');
  insert into branches values ('${branchA1}', '${orgA}'), ('${branchA2}', '${orgA}'), ('${branchB}', '${orgB}');
  insert into staff_memberships values
    ('${ownerA}', '${orgA}', 'owner', null), ('${staffA1}', '${orgA}', 'staff', '${branchA1}'),
    ('${trainerA}', '${orgA}', 'trainer', null), ('${ownerB}', '${orgB}', 'owner', null);
  insert into platform_packages values ('${pkgRegular}', 'regular'), ('${pkgSmart}', 'smart');
  insert into organization_subscriptions values
    ('${orgA}', '${pkgRegular}', 'active', now() + interval '20 days', 3),
    ('${orgB}', '${pkgSmart}', 'active', now() + interval '20 days', 3);
`);

const migration = readFileSync("supabase/migrations/0113_smart_access.sql", "utf8");
await db.exec(migration);

const rows = async (sql, values = []) => (await db.query(sql, values)).rows;
const scalar = async (sql, values = []) => Object.values((await rows(sql, values))[0] ?? { v: null })[0];

// Run `fn` as an authenticated user, inside a transaction that is always
// rolled back unless `commit` is set — so RLS is what the assertion sees.
async function as(userId, fn, { commit = true } = {}) {
  await db.exec("begin");
  try {
    await db.query("select set_config('test.user_id', $1, true)", [userId]);
    await db.exec("set local role authenticated");
    const result = await fn();
    await db.exec(commit ? "commit" : "rollback");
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

// Members (inserted as superuser for setup).
const memberA1 = (await rows(`insert into members(organization_id, branch_id, first_name, phone_e164) values ($1,$2,'Asha','+919800000001') returning id`, [orgA, branchA1]))[0].id;
const memberA2 = (await rows(`insert into members(organization_id, branch_id, first_name, phone_e164) values ($1,$2,'Ravi','+919800000002') returning id`, [orgA, branchA2]))[0].id;
const memberB = (await rows(`insert into members(organization_id, branch_id, first_name, phone_e164) values ($1,$2,'Bina','+919800000003') returning id`, [orgB, branchB]))[0].id;

await test("additive: existing packages are not Smart Access by default", async () => {
  assert.equal(await scalar("select count(*)::int from platform_packages where includes_smart_access"), 0);
});

await test("entitlement follows the package flag and the paid period (+grace)", async () => {
  assert.equal(await scalar("select app.smart_access_entitled($1)", [orgB]), false);
  await db.query("update platform_packages set includes_smart_access = true where id = $1", [pkgSmart]);
  assert.equal(await scalar("select app.smart_access_entitled($1)", [orgB]), true);
  assert.equal(await scalar("select app.smart_access_entitled($1)", [orgA]), false, "regular package stays unentitled");
  await db.query("update organization_subscriptions set current_period_end = now() - interval '2 days' where organization_id = $1", [orgB]);
  assert.equal(await scalar("select app.smart_access_entitled($1)", [orgB]), true, "inside grace");
  await db.query("update organization_subscriptions set current_period_end = now() - interval '4 days' where organization_id = $1", [orgB]);
  assert.equal(await scalar("select app.smart_access_entitled($1)", [orgB]), false, "past grace");
  await db.query("update organization_subscriptions set current_period_end = now() + interval '20 days' where organization_id = $1", [orgB]);
});

await test("owners request access idempotently; staff and other gyms cannot", async () => {
  const id1 = await as(ownerA, () => scalar("select public.request_smart_access($1, 'Please')", [orgA]));
  const id2 = await as(ownerA, () => scalar("select public.request_smart_access($1)", [orgA]));
  assert.equal(id1, id2);
  await assert.rejects(as(staffA1, () => scalar("select public.request_smart_access($1)", [orgA])), /Only the gym owner/);
  await assert.rejects(as(ownerB, () => scalar("select public.request_smart_access($1)", [orgA])), /Only the gym owner/);
  assert.equal(await scalar("select count(*)::int from smart_access_requests"), 1);
});

await test("an owner cannot approve their own request with a direct write", async () => {
  await assert.rejects(as(ownerA, () => db.query("update smart_access_requests set status = 'approved'")), /permission denied/);
  await assert.rejects(as(ownerA, () => db.query(`insert into smart_access_requests(organization_id, requested_by, status) values ($1,$2,'approved')`, [orgA, ownerA])), /permission denied/);
  await assert.rejects(as(ownerA, () => db.query(`insert into biometric_integrations(organization_id, is_enabled, configuration_status) values ($1, true, 'verified')`, [orgA])), /permission denied/);
  assert.equal(await scalar("select status from smart_access_requests"), "pending");
});

await test("request detail is owner-only and scoped to the caller's gym", async () => {
  assert.equal(await as(ownerA, () => scalar("select count(*)::int from smart_access_requests")), 1);
  assert.equal(await as(staffA1, () => scalar("select count(*)::int from smart_access_requests")), 0);
  assert.equal(await as(ownerB, () => scalar("select count(*)::int from smart_access_requests")), 0);
  const staffState = await as(staffA1, () => scalar("select public.smart_access_state($1)", [orgA]));
  assert.equal(staffState.request, null);
  await assert.rejects(as(ownerB, () => scalar("select public.smart_access_state($1)", [orgA])), /Not a member/);
});

await test("cancel works only on the owner's own pending request", async () => {
  const id = await scalar("select id from smart_access_requests");
  await assert.rejects(as(ownerB, () => db.query("select public.cancel_smart_access_request($1)", [id])), /not found/);
  await as(ownerA, () => db.query("select public.cancel_smart_access_request($1)", [id]));
  assert.equal(await scalar("select status from smart_access_requests where id = $1", [id]), "cancelled");
  await assert.rejects(as(ownerA, () => db.query("select public.cancel_smart_access_request($1)", [id])), /Only a pending/);
});

// Platform admin work (approval + integration) simulated as superuser here;
// the real RPCs live in AdminMyFitdesk 1032.
const integrationB = (await rows(`insert into biometric_integrations(organization_id) values ($1) returning id`, [orgB]))[0].id;
const integrationA = (await rows(`insert into biometric_integrations(organization_id) values ($1) returning id`, [orgA]))[0].id;

await test("activation needs entitlement AND enabled AND verified", async () => {
  assert.equal(await scalar("select app.smart_access_active($1)", [orgB]), false);
  await db.query("update biometric_integrations set is_enabled = true, configuration_status = 'connected' where id = $1", [integrationB]);
  assert.equal(await scalar("select app.smart_access_active($1)", [orgB]), false);
  await db.query("update biometric_integrations set configuration_status = 'verified' where id = $1", [integrationB]);
  assert.equal(await scalar("select app.smart_access_active($1)", [orgB]), true);
  assert.ok(await scalar("select activated_at from biometric_integrations where id = $1", [integrationB]));
  assert.equal(await scalar("select count(*)::int from biometric_tracking_periods where integration_id = $1 and ended_at is null", [integrationB]), 1);
  // Gym A: verified and enabled, but on a Regular package — never active.
  await db.query("update biometric_integrations set is_enabled = true, configuration_status = 'verified' where id = $1", [integrationA]);
  assert.equal(await scalar("select app.smart_access_active($1)", [orgA]), false);
});

await test("a regular gym cannot write enrollment mappings, even directly", async () => {
  await assert.rejects(
    as(ownerA, () => db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'101')`, [orgA, memberA1, integrationA])),
    /row-level security/,
  );
});

await test("mappings: create, duplicate refused, same ID allowed in another gym", async () => {
  // Enable gym A properly for the rest of the suite.
  await db.query("update platform_packages set includes_smart_access = true where id = $1", [pkgRegular]);
  await as(ownerA, () => db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'101')`, [orgA, memberA1, integrationA]));
  await assert.rejects(
    as(ownerA, () => db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'101')`, [orgA, memberA2, integrationA])),
    /member_biometric_enrollments_enrollment_key/,
  );
  await as(ownerB, () => db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'101')`, [orgB, memberB, integrationB]));
  assert.equal(await scalar("select count(*)::int from member_biometric_enrollments where essl_enrollment_id = '101'"), 2);
});

await test("cross-gym links are impossible (composite FKs + RLS)", async () => {
  await assert.rejects(
    db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'999')`, [orgA, memberB, integrationA]),
    /foreign key/,
  );
  await assert.rejects(
    db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'999')`, [orgA, memberA2, integrationB]),
    /foreign key/,
  );
  await assert.rejects(
    as(ownerB, () => db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'998')`, [orgA, memberA2, integrationA])),
    /row-level security/,
  );
  await assert.rejects(db.query("update member_biometric_enrollments set member_id = $1 where member_id = $2", [memberA2, memberA1]), /cannot be moved/);
});

await test("branch scope: staff of branch A1 cannot see or map a branch A2 member", async () => {
  assert.equal(await as(staffA1, () => scalar("select count(*)::int from member_biometric_enrollments")), 1);
  assert.equal(await as(ownerB, () => scalar("select count(*)::int from member_biometric_enrollments")), 1);
  await assert.rejects(
    as(staffA1, () => db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'202')`, [orgA, memberA2, integrationA])),
    /row-level security/,
  );
});

await test("trainers can read but never write mappings", async () => {
  assert.equal(await as(trainerA, () => scalar("select count(*)::int from member_biometric_enrollments")), 1);
  await assert.rejects(
    as(trainerA, () => db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'303')`, [orgA, memberA2, integrationA])),
    /row-level security/,
  );
});

await test("edit and unlink an enrollment ID; changes are audited", async () => {
  await as(ownerA, () => db.query("update member_biometric_enrollments set essl_enrollment_id = '105' where member_id = $1", [memberA1]));
  assert.equal(await scalar("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [memberA1]), "105");
  await as(ownerA, () => db.query("delete from member_biometric_enrollments where member_id = $1", [memberA1]));
  assert.equal(await scalar("select count(*)::int from member_biometric_enrollments where member_id = $1", [memberA1]), 0);
  assert.deepEqual(
    (await rows("select action from audit_log where table_name = 'member_biometric_enrollments' and organization_id = $1 order by id", [orgA])).map((r) => r.action),
    ["INSERT", "UPDATE", "DELETE"],
  );
  assert.equal(await scalar("select actor_id from audit_log where table_name = 'member_biometric_enrollments' order by id limit 1"), ownerA);
});

await test("member + mapping are created atomically", async () => {
  const id = await as(ownerA, () => scalar("select public.create_member_with_biometric_enrollment($1,$2,'Neha',null,'+919800000010',null,null,'501')", [orgA, branchA1]));
  assert.equal(await scalar("select essl_enrollment_id from member_biometric_enrollments where member_id = $1", [id]), "501");
  // Duplicate enrollment ID: the member insert must roll back with it.
  await assert.rejects(
    as(ownerA, () => scalar("select public.create_member_with_biometric_enrollment($1,$2,'Om',null,'+919800000011',null,null,'501')", [orgA, branchA1])),
    /member_biometric_enrollments_enrollment_key/,
  );
  assert.equal(await scalar("select count(*)::int from members where phone_e164 = '+919800000011'"), 0);
  // A non-Smart-Access gym cannot use the function to slip a mapping in.
  await db.query("update platform_packages set includes_smart_access = false where id = $1", [pkgRegular]);
  await assert.rejects(
    as(ownerA, () => scalar("select public.create_member_with_biometric_enrollment($1,$2,'Om',null,'+919800000011',null,null,'777')", [orgA, branchA1])),
    /not active/,
  );
  assert.equal(await scalar("select count(*)::int from members where phone_e164 = '+919800000011'"), 0);
  await db.query("update platform_packages set includes_smart_access = true where id = $1", [pkgRegular]);
});

await test("ingest is service-role only", async () => {
  await assert.rejects(as(ownerB, () => db.query("select public.ingest_biometric_attendance($1, '[]'::jsonb)", [integrationB])), /permission denied|Not authorized/);
});

await test("ingest maps only through the integration's own gym and dedupes replays", async () => {
  // '101' is mapped in BOTH gyms; gym B's connector must only ever reach gym B.
  await db.query(`insert into member_biometric_enrollments(organization_id, member_id, integration_id, essl_enrollment_id) values ($1,$2,$3,'101')`, [orgA, memberA2, integrationA]);
  const events = [
    { enrollment_id: "101", timestamp: "2026-10-01T03:30:00Z", type: "check_in", device_id: "D1", external_id: "e1" },
    { enrollment_id: "101", timestamp: "2026-10-01T05:30:00+05:30", type: "check_in", device_id: "D1" },
    { enrollment_id: "404", timestamp: "2026-10-01T04:00:00Z" },
    { enrollment_id: "101", timestamp: "2026-10-01 09:00:00" },
    { enrollment_id: "101", timestamp: "2099-01-01T00:00:00Z" },
  ];
  const first = await asService(() => scalar("select public.ingest_biometric_attendance($1, $2::jsonb, now() - interval '1 hour')", [integrationB, JSON.stringify(events)]));
  assert.deepEqual([first.total, first.accepted, first.duplicates, first.failed, first.status], [5, 2, 0, 3, "partially_failed"]);
  assert.equal(await scalar("select count(*)::int from member_attendance_events where member_id = $1", [memberB]), 2);
  assert.equal(await scalar("select count(*)::int from member_attendance_events where organization_id = $1", [orgA]), 0);
  assert.deepEqual(
    (await rows("select error from biometric_sync_job_items where job_id = $1 order by error", [first.job_id])).map((r) => r.error),
    ["future_timestamp", "timestamp_needs_utc_offset", "unknown_enrollment"],
  );
  const replay = await asService(() => scalar("select public.ingest_biometric_attendance($1, $2::jsonb)", [integrationB, JSON.stringify(events.slice(0, 2))]));
  assert.deepEqual([replay.accepted, replay.duplicates, replay.status], [0, 2, "completed"]);
  assert.equal(await scalar("select count(*)::int from member_attendance_events where member_id = $1", [memberB]), 2);
  const covered = await scalar("select last_successful_sync_at < now() from biometric_integrations where id = $1", [integrationB]);
  assert.equal(covered, true);
});

await test("attendance visibility: own gym only, and gone after a downgrade (rows kept)", async () => {
  assert.equal(await as(ownerB, () => scalar("select count(*)::int from member_attendance_events")), 2);
  assert.equal(await as(ownerA, () => scalar("select count(*)::int from member_attendance_events")), 0);
  await db.query("update platform_packages set includes_smart_access = false where id = $1", [pkgSmart]);
  assert.equal(await as(ownerB, () => scalar("select count(*)::int from member_attendance_events")), 0);
  assert.equal(await as(ownerB, () => scalar("select count(*)::int from member_biometric_enrollments")), 0);
  await assert.rejects(asService(() => scalar("select public.ingest_biometric_attendance($1, '[]'::jsonb)", [integrationB])), /not accepting events/);
  assert.equal(await scalar("select count(*)::int from member_attendance_events where organization_id = $1", [orgB]), 2, "history preserved");
  assert.equal(await scalar("select count(*)::int from member_biometric_enrollments where organization_id = $1", [orgB]), 1, "mappings preserved");
  // Re-upgrade: the same rows come back with no resync needed to read them.
  await db.query("update platform_packages set includes_smart_access = true where id = $1", [pkgSmart]);
  assert.equal(await as(ownerB, () => scalar("select count(*)::int from member_attendance_events")), 2);
});

await test("suspending closes the tracking period and stops ingest", async () => {
  await db.query("update biometric_integrations set configuration_status = 'suspended' where id = $1", [integrationB]);
  assert.equal(await scalar("select count(*)::int from biometric_tracking_periods where integration_id = $1 and ended_at is null", [integrationB]), 0);
  await assert.rejects(asService(() => scalar("select public.ingest_biometric_attendance($1, '[]'::jsonb)", [integrationB])), /not accepting events/);
  assert.equal(await scalar("select app.smart_access_active($1)", [orgB]), false);
});

await test("credentials and sync jobs are never readable by gym users", async () => {
  await db.query(`insert into biometric_integration_credentials(integration_id, organization_id, token_hash, token_hint) values ($1,$2,$3,'ab12')`, [integrationB, orgB, "a".repeat(64)]);
  await assert.rejects(as(ownerB, () => scalar("select count(*) from biometric_integration_credentials")), /permission denied/);
  assert.equal(await as(staffA1, () => scalar("select count(*)::int from biometric_sync_jobs")), 0);
  assert.equal(await as(ownerA, () => scalar("select count(*)::int from biometric_sync_jobs")), 0);
  assert.equal(await as(ownerB, () => scalar("select count(*)::int from biometric_sync_jobs")), 2);
});

await test("function privileges: anon can execute nothing, ingest is service-role only", async () => {
  for (const fn of ["public.smart_access_state(uuid)", "public.request_smart_access(uuid,text)", "public.cancel_smart_access_request(uuid)",
    "public.create_member_with_biometric_enrollment(uuid,uuid,text,text,text,text,text,text)", "public.ingest_biometric_attendance(uuid,jsonb,timestamptz)"]) {
    assert.equal(await scalar("select has_function_privilege('anon', $1, 'execute')", [fn]), false, fn);
  }
  assert.equal(await scalar("select has_function_privilege('authenticated', 'public.ingest_biometric_attendance(uuid,jsonb,timestamptz)', 'execute')"), false);
  assert.equal(await scalar("select has_function_privilege('service_role', 'public.ingest_biometric_attendance(uuid,jsonb,timestamptz)', 'execute')"), true);
});

await test("re-running the migration fails loudly instead of half-applying", async () => {
  await assert.rejects(db.exec(migration), /already exists/);
});


// ── AdminMyFitdesk 1032 (platform-admin RPCs), when that repo is alongside ──
const adminMigrationPath = "../AdminMyFitdesk/supabase/migrations/1032_smart_access_admin.sql";
if (existsSync(adminMigrationPath)) {
  const admin = "d0000000-0000-4000-8000-0000000000a1";
  const orgC = "c1000000-0000-4000-8000-000000000001";
  const ownerC = "c1000000-0000-4000-8000-0000000000f1";
  await db.exec(`
    alter table auth.users add column if not exists email text;
    insert into auth.users(id, email) values ('${admin}', 'admin@myfitdesk.app'), ('${ownerC}', 'c@gym.test');
    insert into organizations values ('${orgC}', 'Gym C');
    insert into branches values ('c1000000-0000-4000-8000-0000000000b1', '${orgC}');
    insert into staff_memberships values ('${ownerC}', '${orgC}', 'owner', null);
    insert into organization_subscriptions values ('${orgC}', '${pkgSmart}', 'active', now() + interval '20 days', 3);
    alter table platform_packages add column if not exists name text, add column if not exists billing_period text,
      add column if not exists status text default 'active', add column if not exists sort_order int default 0;
    create table public.admin_audit_log(id bigserial primary key, admin_id uuid, action text, target_organization_id uuid, detail jsonb, at timestamptz default now());
    create function app.has_platform_permission(p text) returns boolean language sql stable as
      $$ select auth.uid() = '${admin}'::uuid $$;
    create function app.require_reason(p text) returns text language plpgsql immutable as
      $$ begin if p is null or char_length(btrim(p)) < 3 then raise exception 'A reason is required' using errcode='22023'; end if; return btrim(p); end $$;
    create function app.log_admin_action(a text, o uuid, et text, ei text, ov jsonb, nv jsonb, r text, x jsonb default '{}')
      returns void language sql as $$ insert into public.admin_audit_log(admin_id, action, target_organization_id, detail)
      values (auth.uid(), a, o, jsonb_build_object('reason', r) || coalesce(x, '{}')) $$;
  `);
  await db.exec(readFileSync(adminMigrationPath, "utf8"));
  const requestC = await as(ownerC, () => scalar("select public.request_smart_access($1)", [orgC]));

  await test("admin: gym owners cannot use any platform-admin function", async () => {
    await assert.rejects(as(ownerC, () => db.query("select public.admin_review_smart_access_request($1, true, 'self approve')", [requestC])), /Not authorized/);
    await assert.rejects(as(ownerC, () => db.query("select public.admin_update_biometric_integration($1, 'verified', true, 'self enable')", [orgC])), /Not authorized/);
    await assert.rejects(as(ownerC, () => db.query("select public.admin_issue_biometric_ingest_token($1, 'steal token')", [orgC])), /Not authorized/);
    await assert.rejects(as(ownerC, () => db.query("select * from public.admin_list_smart_access_requests()")), /Not authorized/);
    assert.equal(await scalar("select status from smart_access_requests where id = $1", [requestC]), "pending");
  });

  await test("admin: approval cannot bypass the package", async () => {
    await db.query("update platform_packages set includes_smart_access = false where id = $1", [pkgSmart]);
    await assert.rejects(as(admin, () => db.query("select public.admin_review_smart_access_request($1, true, 'Looks good')", [requestC])), /does not include Smart Access/);
    await db.query("update platform_packages set includes_smart_access = true where id = $1", [pkgSmart]);
  });

  await test("admin: approve creates a disabled integration for that gym only; audited", async () => {
    const before = await scalar("select count(*)::int from biometric_integrations");
    await as(admin, () => db.query("select public.admin_review_smart_access_request($1, true, 'Device confirmed', 'K40 at front desk')", [requestC]));
    assert.equal(await scalar("select status from smart_access_requests where id = $1", [requestC]), "approved");
    assert.equal(await scalar("select count(*)::int from biometric_integrations"), before + 1);
    assert.equal(await scalar("select is_enabled from biometric_integrations where organization_id = $1", [orgC]), false);
    assert.equal(await scalar("select app.smart_access_active($1)", [orgC]), false, "approval alone does not activate");
    assert.equal(await scalar("select action from admin_audit_log order by id desc limit 1"), "smart_access.approve");
    await assert.rejects(as(admin, () => db.query("select public.admin_review_smart_access_request($1, false, 'again')", [requestC])), /Only a pending/);
    const listed = await as(admin, () => rows("select gym_name, status, entitled from public.admin_list_smart_access_requests('approved') where organization_id = $1", [orgC]));
    assert.deepEqual(listed, [{ gym_name: "Gym C", status: "approved", entitled: true }]);
  });

  await test("admin: enabling needs connected/verified; suspending always disables", async () => {
    await assert.rejects(as(admin, () => db.query("select public.admin_update_biometric_integration($1, 'configuring', true, 'too early')", [orgC])), /connected or verified/);
    await as(admin, () => db.query("select public.admin_update_biometric_integration($1, 'verified', true, 'Test punch received')", [orgC]));
    assert.equal(await scalar("select app.smart_access_active($1)", [orgC]), true);
    assert.equal(await scalar("select app.smart_access_active($1)", [orgB]), false, "gym B unaffected (still suspended)");
    const result = await as(admin, () => scalar("select public.admin_update_biometric_integration($1, 'suspended', true, 'Owner downgraded')", [orgC]));
    assert.equal(result.is_enabled, false);
    assert.equal(result.active, false);
  });

  await test("admin: ingest token is returned once, stored only as a hash, rotation invalidates", async () => {
    const token = await as(admin, () => scalar("select public.admin_issue_biometric_ingest_token($1, 'Connector install')", [orgC]));
    assert.match(token, /^fdk_essl_[0-9a-f]{64}$/);
    const stored = await rows("select token_hash, token_hint from biometric_integration_credentials where organization_id = $1", [orgC]);
    assert.equal(stored[0].token_hash, createHash("sha256").update(token).digest("hex"));
    assert.equal(stored[0].token_hint, token.slice(-4));
    assert.equal(JSON.stringify(await rows("select detail from admin_audit_log")).includes(token), false, "token never logged");
    const rotated = await as(admin, () => scalar("select public.admin_issue_biometric_ingest_token($1, 'Rotate')", [orgC]));
    assert.notEqual(rotated, token);
    assert.equal(await scalar("select count(*)::int from biometric_integration_credentials where token_hash = $1", [createHash("sha256").update(token).digest("hex")]), 0);
  });

  await test("admin: package flag is admin-only and audited", async () => {
    await assert.rejects(as(ownerC, () => db.query("select public.admin_set_package_smart_access($1, true, 'me')", [pkgRegular])), /Not authorized/);
    await as(admin, () => db.query("select public.admin_set_package_smart_access($1, false, 'Regular plan')", [pkgRegular]));
    assert.equal(await scalar("select includes_smart_access from platform_packages where id = $1", [pkgRegular]), false);
    assert.equal(await scalar("select action from admin_audit_log order by id desc limit 1"), "package.smart_access");
  });

  await test("admin: privileges, anon cannot execute any admin function", async () => {
    for (const fn of ["public.admin_review_smart_access_request(uuid,boolean,text,text)", "public.admin_issue_biometric_ingest_token(uuid,text)",
      "public.admin_update_biometric_integration(uuid,text,boolean,text,text)", "public.admin_set_package_smart_access(uuid,boolean,text)"]) {
      assert.equal(await scalar("select has_function_privilege('anon', $1, 'execute')", [fn]), false, fn);
    }
  });
} else {
  console.log("SKIP admin 1032 tests (AdminMyFitdesk not found alongside)");
}


// ── supabase/apply/0113_verify.sql and the repair script ──
const verifySql = readFileSync("supabase/apply/0113_verify.sql", "utf8");
const verifyRows = async () => (await db.query(verifySql)).rows;

await test("verify script: every check passes on the final schema", async () => {
  // The suite above switched packages on and enabled integrations; reset the
  // two data checks to the fresh-deploy state the script expects.
  await db.query("update platform_packages set includes_smart_access = false");
  await db.query("update biometric_integrations set is_enabled = false");
  const failed = (await verifyRows()).filter((r) => r.result !== "PASS");
  const expected = existsSync(adminMigrationPath) ? [] : ["platform-admin Smart Access functions exist"];
  assert.deepEqual(failed.map((r) => r.check_name), expected);
});

await test("verify script catches the early-draft trigger; repair script fixes it and is re-runnable", async () => {
  await db.exec(`
    drop trigger biometric_integration_stamp_activation on public.biometric_integrations;
    drop trigger biometric_tracking_period_sync on public.biometric_integrations;
    create trigger biometric_tracking_period_sync before insert or update of is_enabled, configuration_status
      on public.biometric_integrations for each row execute function app.biometric_tracking_period_sync();`);
  const failed = (await verifyRows()).filter((r) => r.result === "FAIL").map((r) => r.check_name).sort();
  assert.deepEqual(failed.filter((n) => n.includes("trigger")), ["activation stamp trigger exists (BEFORE)", "tracking trigger is AFTER INSERT/UPDATE"]);
  const repair = readFileSync("supabase/apply/0113_repair_tracking_trigger.sql", "utf8");
  await db.exec(repair);
  await db.exec(repair);
  assert.equal((await verifyRows()).filter((r) => r.check_name.includes("trigger") && r.result !== "PASS").length, 0);
});

console.log(`
${checks} checks passed`);
