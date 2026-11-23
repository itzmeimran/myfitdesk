import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const ORG = "00000000-0000-4000-8000-000000000001";
const MEMBER = "00000000-0000-4000-8000-000000000002";

await db.exec(`
  create role anon;
  create role authenticated;
  create role service_role;
  create schema auth;
  create schema app;
  create table auth.users (id uuid primary key);
  create function auth.role() returns text language sql stable set search_path = ''
    as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
  create function auth.uid() returns uuid language sql stable set search_path = ''
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function app.current_user_org_ids() returns uuid[] language sql stable security definer set search_path = ''
    as $$ select array['${ORG}'::uuid] $$;
  create function app.is_owner_or_staff(uuid) returns boolean language sql stable security definer set search_path = ''
    as $$ select true $$;

  create table public.organizations (id uuid primary key);
  create table public.members (
    id uuid primary key,
    organization_id uuid not null,
    phone_e164 text,
    whatsapp_opt_out boolean not null default false,
    updated_at timestamptz not null default now()
  );
  create table public.leads (
    id uuid primary key,
    organization_id uuid not null,
    phone_e164 text
  );
  create table public.whatsapp_messages (
    id uuid primary key,
    organization_id uuid not null,
    phone_number_e164 text not null,
    direction text not null,
    status text not null,
    error_code text,
    error_message text,
    next_attempt_at timestamptz,
    locked_at timestamptz
  );
  create table public.bulk_communication_recipients (
    id uuid primary key,
    organization_id uuid not null,
    phone_e164 text not null,
    status text not null,
    error_message text,
    attempted_at timestamptz,
    claimed_at timestamptz
  );

  insert into public.organizations values ('${ORG}');
  insert into auth.users values ('00000000-0000-4000-8000-000000000099');
  insert into public.members (id, organization_id, phone_e164, whatsapp_opt_out)
    values ('${MEMBER}', '${ORG}', '+919999999999', true);
  insert into public.whatsapp_messages
    values ('00000000-0000-4000-8000-000000000003', '${ORG}', '+918888888888', 'outbound', 'queued', null, null, now(), now());
  insert into public.bulk_communication_recipients
    values ('00000000-0000-4000-8000-000000000004', '${ORG}', '+918888888888', 'pending', null, null, null);
`);

await db.exec(readFileSync(new URL("../supabase/migrations/0172_whatsapp_contact_preferences.sql", import.meta.url), "utf8"));

const legacy = await db.query(`
  select status, source from public.whatsapp_contact_preferences
  where organization_id = '${ORG}' and phone_e164 = '+919999999999'
`);
assert.deepEqual(legacy.rows, [{ status: "opted_out", source: "legacy_member_opt_out" }]);

await db.exec(`select set_config('request.jwt.claim.role', 'service_role', false)`);
const first = await db.query(`
  select public.set_whatsapp_contact_preference(
    '${ORG}', '+918888888888', 'opted_out', 'inbound_stop', null, null, 'wamid.stop.1'
  ) as inserted
`);
assert.equal(first.rows[0].inserted, true);

const stopped = await db.query(`
  select
    (select status from public.whatsapp_messages where phone_number_e164 = '+918888888888') message_status,
    (select status from public.bulk_communication_recipients where phone_e164 = '+918888888888') recipient_status,
    (select count(*)::int from public.whatsapp_contact_preference_events
      where inbound_meta_message_id = 'wamid.stop.1') evidence_count
`);
assert.deepEqual(stopped.rows, [{ message_status: "skipped", recipient_status: "skipped", evidence_count: 1 }]);

const duplicate = await db.query(`
  select public.set_whatsapp_contact_preference(
    '${ORG}', '+918888888888', 'opted_out', 'inbound_stop', null, null, 'wamid.stop.1'
  ) as inserted
`);
assert.equal(duplicate.rows[0].inserted, false);

await db.exec(`
  select set_config('request.jwt.claim.role', 'authenticated', false);
  select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000099', false);
`);
await assert.rejects(
  db.query(`select public.set_whatsapp_contact_preference(
    '${ORG}', '+919999999999', 'unknown', 'manual_member', 'member', '${MEMBER}', null
  )`),
  /Record affirmative permission/,
);

await db.query(`select public.set_whatsapp_contact_preference(
  '${ORG}', '+919999999999', 'opted_in', 'manual_member', 'member', '${MEMBER}', null
)`);
const permitted = await db.query(`
  select whatsapp_permission_status, whatsapp_opt_out from public.members where id = '${MEMBER}'
`);
assert.deepEqual(permitted.rows, [{ whatsapp_permission_status: "opted_in", whatsapp_opt_out: false }]);

const verification = await db.query(
  readFileSync(new URL("../supabase/apply/0172_verify.sql", import.meta.url), "utf8"),
);
assert.equal(verification.rows.length, 14);
assert.ok(verification.rows.every((row) => row.result === "PASS"), JSON.stringify(verification.rows));

console.log("WhatsApp contact preference DB tests passed");

