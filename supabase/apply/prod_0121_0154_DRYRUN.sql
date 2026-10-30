-- PRODUCTION DRY RUN: migrations 0121-0154 (all 34, including 0150).
-- Run on PRODUCTION (clbphruocsqsmklmrloq). It applies everything inside ONE transaction, then runs a
-- self-test on real member and membership rows, then stops with an intentional error that ROLLS
-- EVERYTHING BACK. Success = the last error reads "DRY RUN OK ... NOTHING WAS SAVED".
-- Any other error is a real problem: it names the statement. Nothing is changed either way.
begin;

-- ==================== 0121_biometric_devices.sql ====================
-- ═══════════════════════════════════════════════════════════════════════
-- 0121 — Smart Access, Phase 1: the biometric device registry.
--
-- REQUIRES 0113 (Smart Access) and 0115 (staff attendance) applied first.
-- Additive: two new tables, one function, one trigger swap. Nothing existing
-- is dropped or rewritten.
--
-- An eSSL device identifies itself by serial number alone (SN=…, no token),
-- so the serial → gym mapping is the whole trust boundary of the push
-- receiver (/iclock). Only a platform admin can link a serial to a gym and
-- branch (AdminMyFitdesk 1034). The gym owner sees it read-only.
--
--   biometric_devices            linked serials. One serial belongs to one gym.
--   biometric_unclaimed_devices  serials that called in but are linked to no
--                                gym. Their punches are never ingested.
--   biometric_device_checkin()   the receiver's one call per request: records
--                                the sighting, reports whether punches may be
--                                ingested, and keeps attendance coverage
--                                honest across several devices.
-- ═══════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────────────────────────
-- 1. biometric_devices
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.biometric_devices (
  id uuid primary key default gen_random_uuid(),
  serial text not null check (serial ~ '^[A-Z0-9_-]{1,64}$'),
  organization_id uuid not null,
  integration_id uuid not null,
  -- The branch decides which timezone the device's wall-clock punches are in.
  branch_id uuid not null,
  label text check (label is null or char_length(btrim(label)) between 1 and 80),
  firmware text check (firmware is null or char_length(firmware) <= 80),
  status text not null default 'active' check (status in ('active', 'disabled')),
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  -- "Everything this device holds up to here has reached us", advanced by its
  -- polls. The integration's last_successful_sync_at is the minimum of these
  -- across the gym's active devices, so a second branch's device that is
  -- offline cannot be papered over by the first one's polls.
  covered_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint biometric_devices_serial_key unique (serial),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict,
  foreign key (branch_id, organization_id)
    references public.branches (id, organization_id) on delete restrict
);
create index if not exists biometric_devices_integration_idx on public.biometric_devices (integration_id);

drop trigger if exists set_updated_at on public.biometric_devices;
create trigger set_updated_at before update on public.biometric_devices
  for each row execute function app.set_updated_at();

-- A device may be relabelled, moved between branches or disabled. It can never
-- be re-pointed at another gym or serial: unlink and link again instead.
create or replace function app.biometric_devices_immutable_keys()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.serial is distinct from old.serial
     or new.organization_id is distinct from old.organization_id
     or new.integration_id is distinct from old.integration_id then
    raise exception 'A device cannot be moved to another gym. Unlink it and link it again.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists biometric_devices_immutable_keys on public.biometric_devices;
create trigger biometric_devices_immutable_keys
  before update on public.biometric_devices
  for each row execute function app.biometric_devices_immutable_keys();

-- ───────────────────────────────────────────────────────────────────────
-- 2. biometric_unclaimed_devices — serials seen with no gym. Platform-admin
--    eyes only (through AdminMyFitdesk RPCs). No policy of any kind.
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.biometric_unclaimed_devices (
  serial text primary key check (serial ~ '^[A-Z0-9_-]{1,64}$'),
  firmware text check (firmware is null or char_length(firmware) <= 80),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- ───────────────────────────────────────────────────────────────────────
-- 3. RLS. The gym OWNER may read its devices, and only while Smart Access is
--    active. A serial is the only thing a device proves about itself, so it
--    is not shown to staff or trainers. No client write policy exists.
-- ───────────────────────────────────────────────────────────────────────
alter table public.biometric_devices enable row level security;
alter table public.biometric_devices force row level security;
alter table public.biometric_unclaimed_devices enable row level security;
alter table public.biometric_unclaimed_devices force row level security;

revoke all on public.biometric_devices, public.biometric_unclaimed_devices from anon, authenticated;
grant select on public.biometric_devices to authenticated;
grant all on public.biometric_devices, public.biometric_unclaimed_devices to service_role;

drop policy if exists biometric_devices_select_owner on public.biometric_devices;
create policy biometric_devices_select_owner on public.biometric_devices
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner(organization_id)
    and app.smart_access_active(organization_id)
  );

-- Link, relabel, move and unlink show in the gym's Activity screen. Polls only
-- touch last_seen_at / firmware / covered_until, which are deliberately not in
-- this column list, so a device calling in every minute writes no audit rows.
drop trigger if exists audit_biometric_devices on public.biometric_devices;
create trigger audit_biometric_devices
  after insert or delete or update of label, status, branch_id on public.biometric_devices
  for each row execute function app.write_audit();

-- 0113 audited EVERY update of biometric_integrations, which was harmless while
-- only a batch of punches touched last_event_received_at. With devices
-- advancing last_successful_sync_at it would write an audit row every few
-- minutes per gym. Audit what an admin or owner can actually change.
drop trigger if exists audit_biometric_integrations on public.biometric_integrations;
create trigger audit_biometric_integrations
  after insert or delete or update of configuration_status, is_enabled, integration_name, activated_at
  on public.biometric_integrations
  for each row execute function app.write_audit();

-- ───────────────────────────────────────────────────────────────────────
-- 4. biometric_device_checkin — called by the /iclock receiver with the
--    service role, once per device request.
--
--    Returns {linked:false} for a serial no gym owns (and remembers it, up to
--    500 distinct serials so random traffic cannot grow the table without
--    bound). For a linked device it returns the branch timezone and whether
--    punches may be ingested right now: the device is enabled AND the gym's
--    Smart Access is active (entitled + enabled + verified).
--
--    p_advance_coverage is true only for a command poll. A poll proves the
--    device is online, and a device flushes its buffered punches as soon as it
--    reconnects, so everything up to about now is in. Coverage is set 2
--    minutes behind now, and the gym-wide value only moves once the slowest
--    active device has moved it by 10 minutes.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.biometric_device_checkin(
  p_serial text,
  p_firmware text default null,
  p_advance_coverage boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_firmware text := nullif(left(btrim(coalesce(p_firmware, '')), 80), '');
  v_dev public.biometric_devices%rowtype;
  v_tz text;
  v_active boolean;
  v_heartbeat boolean;
  v_advance boolean;
  v_min timestamptz;
  v_current timestamptz;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_serial !~ '^[A-Z0-9_-]{1,64}$' then
    raise exception 'Invalid device serial' using errcode = '22023';
  end if;

  select * into v_dev from public.biometric_devices where serial = v_serial;

  if not found then
    update public.biometric_unclaimed_devices
       set last_seen_at = now(), firmware = coalesce(v_firmware, firmware)
     where serial = v_serial and last_seen_at < now() - interval '1 minute';
    if not found
       and not exists (select 1 from public.biometric_unclaimed_devices where serial = v_serial)
       and (select count(*) from public.biometric_unclaimed_devices) < 500 then
      insert into public.biometric_unclaimed_devices (serial, firmware)
      values (v_serial, v_firmware)
      on conflict (serial) do nothing;
    end if;
    return jsonb_build_object('linked', false);
  end if;

  v_active := v_dev.status = 'active' and app.smart_access_active(v_dev.organization_id);
  select b.timezone into v_tz from public.branches b where b.id = v_dev.branch_id;

  v_heartbeat := v_dev.last_seen_at is null
              or v_dev.last_seen_at < now() - interval '1 minute'
              or (v_firmware is not null and v_firmware is distinct from v_dev.firmware);
  v_advance := p_advance_coverage and v_active
           and (v_dev.covered_until is null or v_dev.covered_until < now() - interval '3 minutes');

  if v_heartbeat or v_advance then
    update public.biometric_devices
       set first_seen_at = coalesce(first_seen_at, now()),
           last_seen_at = case when v_heartbeat then now() else last_seen_at end,
           firmware = coalesce(v_firmware, firmware),
           covered_until = case
             when v_advance then greatest(coalesce(covered_until, '-infinity'::timestamptz), now() - interval '2 minutes')
             else covered_until
           end
     where id = v_dev.id;
  end if;

  if v_advance then
    -- A device that has never reported coverage holds the gym-wide value back.
    select min(coalesce(d.covered_until, '-infinity'::timestamptz)) into v_min
      from public.biometric_devices d
     where d.integration_id = v_dev.integration_id and d.status = 'active';
    select i.last_successful_sync_at into v_current
      from public.biometric_integrations i where i.id = v_dev.integration_id;
    if v_min is not null and v_min > '-infinity'::timestamptz
       and (v_current is null or v_min > v_current + interval '10 minutes') then
      update public.biometric_integrations
         set last_successful_sync_at = least(v_min, now())
       where id = v_dev.integration_id;
    end if;
  end if;

  return jsonb_build_object(
    'linked', true,
    'device_id', v_dev.id,
    'organization_id', v_dev.organization_id,
    'integration_id', v_dev.integration_id,
    'branch_id', v_dev.branch_id,
    'timezone', coalesce(v_tz, 'Asia/Kolkata'),
    'status', v_dev.status,
    'active', v_active
  );
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function public.biometric_device_checkin(text, text, boolean) from public, anon, authenticated;
grant execute on function public.biometric_device_checkin(text, text, boolean) to service_role;
revoke execute on function app.biometric_devices_immutable_keys() from public, anon, authenticated;


-- ==================== 0122_biometric_enrollment_and_commands.sql ====================
-- ═══════════════════════════════════════════════════════════════════════
-- 0122 — Smart Access, Phase 2A: enrollment-ID ledger and device command queue.
--
-- REQUIRES 0113 (Smart Access), 0115 (staff attendance) and 0121 (devices).
-- Additive: one column, four tables, helper functions. Nothing existing is
-- dropped or rewritten.
--
--   biometric_enrollment_ids   the ledger. EVERY enrollment ID that exists at a
--                              gym, whether MyFitDesk allocated it, an owner
--                              typed it, or it was seen on the device: which
--                              person holds it (member / staff / nobody), where
--                              it came from, and the status of that person's
--                              face / fingerprint / card on the device. An ID is
--                              never deleted and never reused, because unlinking
--                              a person does not remove them from the device.
--   biometric_device_users     which devices are known to hold which ID.
--   biometric_device_commands  the queue of commands waiting for a device to
--                              poll for them.
--
-- Why a ledger: the device already holds users MyFitDesk has never heard of. A
-- number handed out blindly could collide with one of them, and enrolling over
-- that ID would replace that person's face. The allocator therefore picks the
-- lowest number at or above the gym's floor (default 1001) that no ledger row
-- holds. The ledger learns about unknown IDs from the device itself: every
-- punch it sends names an ID (biometric_note_device_ids).
--
-- Device commands are NEVER taken from a client. The command text is built here
-- from fixed templates (the shapes proven on the test device, SMART-ACCESS.md
-- "Device commands"), from a validated ID and a sanitised name. There is no
-- delete kind yet: deleting needs the before/after count check, which needs the
-- device's INFO reply format, and that is captured by the first INFO command.
-- ═══════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────────────────────────
-- 1. Where a gym's numbering starts. Unrelated to any ID already in use: the
--    allocator skips every ID in the ledger.
-- ───────────────────────────────────────────────────────────────────────
alter table public.biometric_integrations
  add column if not exists enrollment_id_floor integer not null default 1001;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'biometric_integrations_floor_check') then
    alter table public.biometric_integrations
      add constraint biometric_integrations_floor_check check (enrollment_id_floor between 1 and 999999);
  end if;
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 2. The ledger.
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.biometric_enrollment_ids (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  integration_id uuid not null,
  enrollment_id text not null check (enrollment_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  -- Numeric IDs only, for finding the next free number.
  enrollment_number bigint generated always as (
    case when enrollment_id ~ '^[0-9]{1,9}$' then enrollment_id::bigint end
  ) stored,
  holder text not null default 'unassigned' check (holder in ('member', 'staff', 'unassigned')),
  member_id uuid,
  staff_membership_id uuid,
  -- allocated: MyFitDesk chose it (and created the user on the device).
  -- manual: an owner typed an ID that already existed on the device.
  -- discovered: seen in a punch, linked to nobody yet.
  source text not null check (source in ('allocated', 'manual', 'discovered')),
  origin_device_serial text,
  face_status text not null default 'none'
    check (face_status in ('none', 'pending', 'awaiting_device', 'enrolled', 'failed')),
  face_enrolled_at timestamptz,
  fingerprint_status text not null default 'none'
    check (fingerprint_status in ('none', 'pending', 'awaiting_device', 'enrolled', 'failed')),
  fingerprint_enrolled_at timestamptz,
  card_status text not null default 'none'
    check (card_status in ('none', 'pending', 'awaiting_device', 'enrolled', 'failed')),
  card_enrolled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint biometric_enrollment_ids_key unique (integration_id, enrollment_id),
  check ((holder = 'member') = (member_id is not null)),
  check ((holder = 'staff') = (staff_membership_id is not null)),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict,
  foreign key (member_id, organization_id)
    references public.members (id, organization_id) on delete restrict
);
create index if not exists biometric_enrollment_ids_number_idx
  on public.biometric_enrollment_ids (integration_id, enrollment_number) where enrollment_number is not null;
create index if not exists biometric_enrollment_ids_member_idx
  on public.biometric_enrollment_ids (member_id) where member_id is not null;

drop trigger if exists set_updated_at on public.biometric_enrollment_ids;
create trigger set_updated_at before update on public.biometric_enrollment_ids
  for each row execute function app.set_updated_at();

create or replace function app.biometric_enrollment_ids_immutable_keys()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.enrollment_id is distinct from old.enrollment_id
     or new.organization_id is distinct from old.organization_id
     or new.integration_id is distinct from old.integration_id then
    raise exception 'An enrollment ID cannot be changed or moved to another gym.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists biometric_enrollment_ids_immutable_keys on public.biometric_enrollment_ids;
create trigger biometric_enrollment_ids_immutable_keys
  before update on public.biometric_enrollment_ids
  for each row execute function app.biometric_enrollment_ids_immutable_keys();

-- Which devices are known to hold which ID. History is kept after a device is
-- unlinked, so there is no foreign key to biometric_devices.
create table if not exists public.biometric_device_users (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  integration_id uuid not null,
  device_serial text not null check (device_serial ~ '^[A-Z0-9_-]{1,64}$'),
  enrollment_id text not null,
  confirmed_at timestamptz not null default now(),
  constraint biometric_device_users_key unique (integration_id, device_serial, enrollment_id),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict
);

-- ───────────────────────────────────────────────────────────────────────
-- 3. The command queue. One row per command; the device is addressed by
--    serial so unlinking a device never has to delete its history.
-- ───────────────────────────────────────────────────────────────────────
create table if not exists public.biometric_device_commands (
  id uuid primary key default gen_random_uuid(),
  -- What the device sees and echoes back as ID=<n>.
  device_cmd_id bigint generated always as identity,
  organization_id uuid not null,
  integration_id uuid not null,
  device_serial text not null check (device_serial ~ '^[A-Z0-9_-]{1,64}$'),
  kind text not null check (kind in ('info', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint')),
  enrollment_id text,
  member_id uuid,
  command_text text not null check (char_length(command_text) <= 500 and command_text !~ '[\r\n]'),
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'succeeded', 'failed', 'expired', 'cancelled')),
  attempts integer not null default 0,
  result_code integer,
  result_detail text check (result_detail is null or char_length(result_detail) <= 1000),
  requested_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz not null default now() + interval '24 hours',
  constraint biometric_device_commands_cmd_key unique (device_cmd_id),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict,
  foreign key (member_id, organization_id)
    references public.members (id, organization_id) on delete restrict
);
create index if not exists biometric_device_commands_queue_idx
  on public.biometric_device_commands (device_serial, status, created_at);
create index if not exists biometric_device_commands_member_idx
  on public.biometric_device_commands (member_id, created_at desc) where member_id is not null;
-- A double click never queues the same thing twice.
create unique index if not exists biometric_device_commands_one_outstanding
  on public.biometric_device_commands (integration_id, device_serial, kind, coalesce(enrollment_id, ''))
  where status in ('queued', 'sent');

-- ───────────────────────────────────────────────────────────────────────
-- 4. RLS. Reads only; every write goes through the functions below.
-- ───────────────────────────────────────────────────────────────────────
alter table public.biometric_enrollment_ids enable row level security;
alter table public.biometric_enrollment_ids force row level security;
alter table public.biometric_device_users enable row level security;
alter table public.biometric_device_users force row level security;
alter table public.biometric_device_commands enable row level security;
alter table public.biometric_device_commands force row level security;

revoke all on public.biometric_enrollment_ids, public.biometric_device_users, public.biometric_device_commands
  from anon, authenticated;
grant select on public.biometric_enrollment_ids, public.biometric_device_users, public.biometric_device_commands
  to authenticated;
grant all on public.biometric_enrollment_ids, public.biometric_device_users, public.biometric_device_commands
  to service_role;

-- A member's row is visible with the member (branch scope applies inside the
-- EXISTS); staff rows, unassigned IDs and everything else are the owner's.
drop policy if exists biometric_enrollment_ids_select on public.biometric_enrollment_ids;
create policy biometric_enrollment_ids_select on public.biometric_enrollment_ids
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.smart_access_active(organization_id)
    and (
      app.is_owner(organization_id)
      or (holder = 'member' and exists (
        select 1 from public.members m
         where m.id = biometric_enrollment_ids.member_id and m.organization_id = biometric_enrollment_ids.organization_id))
    )
  );
drop policy if exists biometric_device_commands_select on public.biometric_device_commands;
create policy biometric_device_commands_select on public.biometric_device_commands
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.smart_access_active(organization_id)
    and (
      app.is_owner(organization_id)
      or (member_id is not null and exists (
        select 1 from public.members m
         where m.id = biometric_device_commands.member_id and m.organization_id = biometric_device_commands.organization_id))
    )
  );
drop policy if exists biometric_device_users_select_owner on public.biometric_device_users;
create policy biometric_device_users_select_owner on public.biometric_device_users
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner(organization_id)
    and app.smart_access_active(organization_id)
  );

-- Queued commands are worth an audit row; their status changes are not.
drop trigger if exists audit_biometric_device_commands on public.biometric_device_commands;
create trigger audit_biometric_device_commands
  after insert on public.biometric_device_commands
  for each row execute function app.write_audit();

-- ───────────────────────────────────────────────────────────────────────
-- 5. Keep the ledger in step with the two mapping tables (0113 / 0115). They
--    stay the source of truth for who an attendance punch belongs to; the
--    ledger records that the ID exists and is taken.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.biometric_ledger_from_member_mapping()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and (tg_op = 'DELETE' or old.essl_enrollment_id is distinct from new.essl_enrollment_id) then
    -- The ID stays occupied on the device; it just has no holder now.
    update public.biometric_enrollment_ids
       set holder = 'unassigned', member_id = null
     where integration_id = old.integration_id and enrollment_id = old.essl_enrollment_id
       and member_id = old.member_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    insert into public.biometric_enrollment_ids
      (organization_id, integration_id, enrollment_id, holder, member_id, source)
    values (new.organization_id, new.integration_id, new.essl_enrollment_id, 'member', new.member_id, 'manual')
    on conflict (integration_id, enrollment_id)
    do update set holder = 'member', member_id = excluded.member_id, staff_membership_id = null;
  end if;
  return null;
end;
$$;
drop trigger if exists biometric_ledger_member_mapping on public.member_biometric_enrollments;
create trigger biometric_ledger_member_mapping
  after insert or update of essl_enrollment_id or delete on public.member_biometric_enrollments
  for each row execute function app.biometric_ledger_from_member_mapping();

create or replace function app.biometric_ledger_from_staff_mapping()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and (tg_op = 'DELETE' or old.essl_enrollment_id is distinct from new.essl_enrollment_id) then
    update public.biometric_enrollment_ids
       set holder = 'unassigned', staff_membership_id = null
     where integration_id = old.integration_id and enrollment_id = old.essl_enrollment_id
       and staff_membership_id = old.staff_membership_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    insert into public.biometric_enrollment_ids
      (organization_id, integration_id, enrollment_id, holder, staff_membership_id, source)
    values (new.organization_id, new.integration_id, new.essl_enrollment_id, 'staff', new.staff_membership_id, 'manual')
    on conflict (integration_id, enrollment_id)
    do update set holder = 'staff', staff_membership_id = excluded.staff_membership_id, member_id = null;
  end if;
  return null;
end;
$$;
drop trigger if exists biometric_ledger_staff_mapping on public.staff_biometric_enrollments;
create trigger biometric_ledger_staff_mapping
  after insert or update of essl_enrollment_id or delete on public.staff_biometric_enrollments
  for each row execute function app.biometric_ledger_from_staff_mapping();

-- Everything already mapped takes its place in the ledger.
insert into public.biometric_enrollment_ids (organization_id, integration_id, enrollment_id, holder, member_id, source)
select organization_id, integration_id, essl_enrollment_id, 'member', member_id, 'manual'
  from public.member_biometric_enrollments
on conflict (integration_id, enrollment_id) do nothing;
insert into public.biometric_enrollment_ids (organization_id, integration_id, enrollment_id, holder, staff_membership_id, source)
select organization_id, integration_id, essl_enrollment_id, 'staff', staff_membership_id, 'manual'
  from public.staff_biometric_enrollments
on conflict (integration_id, enrollment_id) do nothing;

-- ───────────────────────────────────────────────────────────────────────
-- 6. Command text. The only place a device command is written.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.biometric_safe_name(p_name text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(nullif(btrim(left(btrim(regexp_replace(coalesce(p_name, ''), '[^A-Za-z0-9 .''-]', '', 'g')), 24)), ''), 'Member');
$$;

create or replace function app.biometric_command_text(
  p_kind text,
  p_enrollment_id text,
  p_name text default null,
  p_finger_id integer default 0
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, app, pg_temp
as $$
begin
  if p_kind = 'info' then
    return 'INFO';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'Invalid enrollment ID' using errcode = '22023';
  end if;
  if p_kind = 'query_user' then
    return 'DATA QUERY USERINFO PIN=' || p_enrollment_id;
  elsif p_kind = 'upsert_user' then
    -- Creates the user. It blanks card, password and validity, so it is only
    -- ever queued for IDs MyFitDesk allocated itself.
    return 'DATA UPDATE USERINFO PIN=' || p_enrollment_id
      || E'\tName=' || app.biometric_safe_name(p_name)
      || E'\tPri=0\tPasswd=\tCard=\tGrp=1\tTZ=0000000100000000\tVerify=0\tViceCard=\tStartDatetime=0\tEndDatetime=0';
  elsif p_kind = 'enroll_face' then
    return 'ENROLL_BIO TYPE=9' || E'\tNO=0\tPIN=' || p_enrollment_id || E'\tRETRY=3\tOVERWRITE=1';
  elsif p_kind = 'enroll_fingerprint' then
    if p_finger_id is null or p_finger_id not between 0 and 9 then
      raise exception 'Finger number must be 0 to 9' using errcode = '22023';
    end if;
    return 'ENROLL_FP PIN=' || p_enrollment_id || E'\tFID=' || p_finger_id || E'\tRETRY=3\tOVERWRITE=1';
  end if;
  raise exception 'Unsupported command' using errcode = '22023';
end;
$$;

-- Sets one credential's status on a ledger row.
create or replace function app.biometric_set_credential(
  p_integration uuid,
  p_enrollment_id text,
  p_credential text,
  p_status text,
  p_stamp boolean default false
)
returns void
language sql
set search_path = public, app, pg_temp
as $$
  update public.biometric_enrollment_ids
     set face_status = case when p_credential = 'face' then p_status else face_status end,
         face_enrolled_at = case when p_credential = 'face' and p_stamp then now() else face_enrolled_at end,
         fingerprint_status = case when p_credential = 'fingerprint' then p_status else fingerprint_status end,
         fingerprint_enrolled_at = case when p_credential = 'fingerprint' and p_stamp then now() else fingerprint_enrolled_at end
   where integration_id = p_integration and enrollment_id = p_enrollment_id;
$$;

-- A queued or sent enrollment that never happened: back to what it was before.
create or replace function app.biometric_revert_credential(p_integration uuid, p_enrollment_id text, p_credential text)
returns void
language sql
set search_path = public, app, pg_temp
as $$
  update public.biometric_enrollment_ids
     set face_status = case when p_credential = 'face'
           then case when face_enrolled_at is not null then 'enrolled' else 'none' end else face_status end,
         fingerprint_status = case when p_credential = 'fingerprint'
           then case when fingerprint_enrolled_at is not null then 'enrolled' else 'none' end else fingerprint_status end
   where integration_id = p_integration and enrollment_id = p_enrollment_id;
$$;

create or replace function app.biometric_credential_of(p_kind text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case p_kind when 'enroll_face' then 'face' when 'enroll_fingerprint' then 'fingerprint' end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 7. Allocation. Returns the member's enrollment ID, creating one if they
--    have none. Idempotent: asking twice returns the same ID.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.allocate_biometric_enrollment(p_member_id uuid, p_device_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
  v_int public.biometric_integrations%rowtype;
  v_existing text;
  v_next bigint;
  v_serial text;
begin
  select * into v_member from public.members where id = p_member_id;
  if not found or v_member.deleted_at is not null then
    raise exception 'Member not found.' using errcode = 'P0002';
  end if;
  if auth.uid() is null
     or not (v_member.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_member.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot enroll this member.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_member.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;

  select d.serial into v_serial from public.biometric_devices d
   where d.id = p_device_id and d.organization_id = v_member.organization_id;

  -- One allocation at a time per gym.
  select * into v_int from public.biometric_integrations
   where organization_id = v_member.organization_id and provider = 'essl' for update;
  if not found then
    raise exception 'Smart Access is not set up for this gym.' using errcode = 'P0002';
  end if;

  select essl_enrollment_id into v_existing from public.member_biometric_enrollments
   where integration_id = v_int.id and member_id = p_member_id;
  if v_existing is not null then
    return jsonb_build_object('enrollment_id', v_existing, 'allocated', false);
  end if;

  -- The lowest free number at or above the floor. Candidates are the floor and
  -- every number just after a taken one; the first that is itself free wins.
  select min(c.n) into v_next
    from (
      select v_int.enrollment_id_floor::bigint as n
      union all
      select l.enrollment_number + 1
        from public.biometric_enrollment_ids l
       where l.integration_id = v_int.id and l.enrollment_number >= v_int.enrollment_id_floor
    ) c
   where not exists (
     select 1 from public.biometric_enrollment_ids x
      where x.integration_id = v_int.id and x.enrollment_number = c.n);
  if v_next is null or v_next > 999999999 then
    raise exception 'No free enrollment numbers are left.' using errcode = '53400';
  end if;

  insert into public.biometric_enrollment_ids
    (organization_id, integration_id, enrollment_id, holder, member_id, source, origin_device_serial)
  values (v_member.organization_id, v_int.id, v_next::text, 'member', p_member_id, 'allocated', v_serial);

  insert into public.member_biometric_enrollments (organization_id, member_id, integration_id, essl_enrollment_id)
  values (v_member.organization_id, p_member_id, v_int.id, v_next::text);

  return jsonb_build_object('enrollment_id', v_next::text, 'allocated', true);
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 8. Queueing a command for a member (or INFO for the device, owner only).
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_enrollment_ids%rowtype;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text('info', null);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- Members get an ID the first time anything is queued for them.
    v_enrollment := (public.allocate_biometric_enrollment(p_member_id, p_device_id) ->> 'enrollment_id');
    select * into v_ledger from public.biometric_enrollment_ids
     where integration_id = v_dev.integration_id and enrollment_id = v_enrollment;

    -- upsert_user blanks the card, password and validity of an existing user, so
    -- it is only for IDs MyFitDesk created. Biometric enrollment only changes
    -- the biometrics of the very person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    v_text := app.biometric_command_text(
      p_kind, v_enrollment,
      concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);

    -- A user MyFitDesk created has to exist on the device before it can be
    -- enrolled, so the first enrollment on a device queues the user first. The
    -- queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not exists (
         select 1 from public.biometric_device_users u
          where u.integration_id = v_dev.integration_id and u.device_serial = v_serial and u.enrollment_id = v_enrollment)
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_command_text('upsert_user', v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name)),
              auth.uid());
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  if v_credential is not null then
    perform app.biometric_set_credential(v_dev.integration_id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

-- The devices this person may enroll a member on, without exposing serials:
-- staff cannot read biometric_devices, and a serial is only for the owner.
create or replace function public.list_member_devices(p_member_id uuid)
returns table (id uuid, label text, branch_name text, same_branch boolean, online boolean)
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
begin
  select * into v_member from public.members where members.id = p_member_id;
  if not found or v_member.deleted_at is not null then
    return;
  end if;
  if auth.uid() is null
     or not (v_member.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_member.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids()))
     or not app.smart_access_active(v_member.organization_id) then
    return;
  end if;
  return query
  select d.id,
         coalesce(d.label, 'Device ' || right(d.serial, 4)),
         b.name,
         d.branch_id = v_member.branch_id,
         coalesce(d.last_seen_at > now() - interval '3 minutes', false)
    from public.biometric_devices d
    join public.branches b on b.id = d.branch_id
   where d.organization_id = v_member.organization_id
     and d.status = 'active'
     and (app.is_owner(d.organization_id) or d.branch_id = any (app.current_user_branch_ids()))
   order by (d.branch_id = v_member.branch_id) desc, d.created_at;
end;
$$;

create or replace function public.cancel_biometric_command(p_command_id uuid)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_cmd public.biometric_device_commands%rowtype;
begin
  select * into v_cmd from public.biometric_device_commands where id = p_command_id for update;
  if not found
     or auth.uid() is null
     or not (v_cmd.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_cmd.organization_id) then
    raise exception 'Command not found.' using errcode = '42501';
  end if;
  if v_cmd.status <> 'queued' then
    raise exception 'Only a command the device has not picked up yet can be cancelled.' using errcode = '22023';
  end if;
  update public.biometric_device_commands set status = 'cancelled', completed_at = now() where id = v_cmd.id;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_revert_credential(v_cmd.integration_id, v_cmd.enrollment_id, app.biometric_credential_of(v_cmd.kind));
  end if;
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 9. Device side (service role, called by the /iclock receiver).
-- ───────────────────────────────────────────────────────────────────────

-- Hands the device its next command, or null. One outstanding command per
-- device. A command the device never answered is expired first, so a stuck
-- enrollment cannot block the queue for ever.
create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_credential(v_stale.integration_id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_credential(v_stale.integration_id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

-- The device reports a result (ID=<n>&Return=<code>). Return 0 is success. It
-- does not prove the right thing happened for a delete (SMART-ACCESS.md), which
-- is why there is no delete kind yet; for the kinds here it is the signal.
create or replace function public.complete_biometric_command(
  p_serial text,
  p_device_cmd_id bigint,
  p_return_code integer,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean := p_return_code = 0;
  v_credential text;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(p_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

-- The device names an ID in every punch. Any ID the ledger has not met is
-- recorded as discovered, so the allocator can never hand it out.
create or replace function public.biometric_note_device_ids(p_serial text, p_pins text[])
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_added integer := 0;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or p_pins is null then
    return 0;
  end if;
  if coalesce(array_length(p_pins, 1), 0) > 1000 then
    raise exception 'At most 1000 IDs per call' using errcode = '22023';
  end if;

  with ins as (
    insert into public.biometric_enrollment_ids
      (organization_id, integration_id, enrollment_id, holder, source, origin_device_serial)
    select distinct v_dev.organization_id, v_dev.integration_id, btrim(p), 'unassigned', 'discovered', v_serial
      from unnest(p_pins) p
     where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    on conflict (integration_id, enrollment_id) do nothing
    returning 1
  )
  select count(*) into v_added from ins;
  return v_added;
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function public.allocate_biometric_enrollment(uuid, uuid) from public, anon;
revoke execute on function public.queue_biometric_command(text, uuid, uuid, integer) from public, anon;
revoke execute on function public.list_member_devices(uuid) from public, anon;
revoke execute on function public.cancel_biometric_command(uuid) from public, anon;
grant execute on function public.allocate_biometric_enrollment(uuid, uuid) to authenticated;
grant execute on function public.queue_biometric_command(text, uuid, uuid, integer) to authenticated;
grant execute on function public.list_member_devices(uuid) to authenticated;
grant execute on function public.cancel_biometric_command(uuid) to authenticated;

revoke execute on function public.claim_next_biometric_command(text) from public, anon, authenticated;
revoke execute on function public.complete_biometric_command(text, bigint, integer, text) from public, anon, authenticated;
revoke execute on function public.biometric_note_device_ids(text, text[]) from public, anon, authenticated;
grant execute on function public.claim_next_biometric_command(text) to service_role;
grant execute on function public.complete_biometric_command(text, bigint, integer, text) to service_role;
grant execute on function public.biometric_note_device_ids(text, text[]) to service_role;

revoke execute on function app.biometric_enrollment_ids_immutable_keys() from public, anon, authenticated;
revoke execute on function app.biometric_ledger_from_member_mapping() from public, anon, authenticated;
revoke execute on function app.biometric_ledger_from_staff_mapping() from public, anon, authenticated;
revoke execute on function app.biometric_safe_name(text) from public, anon, authenticated;
revoke execute on function app.biometric_command_text(text, text, text, integer) from public, anon, authenticated;
revoke execute on function app.biometric_set_credential(uuid, text, text, text, boolean) from public, anon, authenticated;
revoke execute on function app.biometric_revert_credential(uuid, text, text) from public, anon, authenticated;
revoke execute on function app.biometric_credential_of(text) from public, anon, authenticated;


-- ==================== 0123_biometric_device_history.sql ====================
-- ═══════════════════════════════════════════════════════════════════════
-- 0123 — Smart Access: a history for every device, and one deliberate way to
-- change a device's serial number.
--
-- REQUIRES 0121 (devices). Additive: one table, two triggers.
--
--   biometric_device_history   one row per change to a device: linked, serial
--                              changed, moved to another branch, disabled /
--                              enabled, relabelled, unlinked. What changed
--                              (from -> to), WHY, and who. Written by a trigger
--                              on biometric_devices, so no path can change a
--                              device without leaving a row, including a change
--                              made directly in the database (recorded with a
--                              "no reason recorded" note instead of a reason).
--                              Platform-admin eyes only (AdminMyFitdesk 1035).
--
-- The reason comes from a transaction-local setting, app.device_reason, that
-- the admin functions set just before they change a device. Poll traffic only
-- touches last_seen_at, firmware and covered_until, which are not tracked here.
--
-- A serial identifies the physical device and is the whole trust boundary of
-- the receiver, so it stays locked against ordinary updates. It can change only
-- through the admin function, which sets app.allow_device_serial_change for
-- the length of that one transaction, requires a reason, and refuses a serial
-- that another gym has linked. The gym and integration can never change.
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists public.biometric_device_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  -- Not a foreign key: the history outlives an unlinked device.
  device_id uuid not null,
  -- The serial the device had when this happened.
  serial text not null,
  event text not null
    check (event in ('linked', 'serial_changed', 'moved', 'disabled', 'enabled', 'relabelled', 'unlinked')),
  -- {"serial": {"from": "A", "to": "B"}, "status": {...}} for a change; the
  -- device's fields for a link or an unlink.
  details jsonb not null default '{}'::jsonb,
  reason text not null check (char_length(reason) between 1 and 500),
  actor_id uuid,
  at timestamptz not null default now()
);
create index if not exists biometric_device_history_org_idx
  on public.biometric_device_history (organization_id, at desc);
create index if not exists biometric_device_history_device_idx
  on public.biometric_device_history (device_id, at desc);

alter table public.biometric_device_history enable row level security;
alter table public.biometric_device_history force row level security;
revoke all on public.biometric_device_history from anon, authenticated;
grant all on public.biometric_device_history to service_role;

create or replace function app.biometric_devices_record_history()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_reason text := left(nullif(btrim(coalesce(current_setting('app.device_reason', true), '')), ''), 500);
  v_event text;
  v_details jsonb := '{}'::jsonb;
begin
  v_reason := coalesce(v_reason, 'Changed directly in the database (no reason recorded)');

  if tg_op = 'INSERT' then
    insert into public.biometric_device_history (organization_id, device_id, serial, event, details, reason, actor_id)
    values (new.organization_id, new.id, new.serial, 'linked',
            jsonb_build_object('serial', new.serial, 'branch_id', new.branch_id, 'label', new.label),
            v_reason, auth.uid());
    return null;
  end if;

  if tg_op = 'DELETE' then
    insert into public.biometric_device_history (organization_id, device_id, serial, event, details, reason, actor_id)
    values (old.organization_id, old.id, old.serial, 'unlinked',
            jsonb_build_object('serial', old.serial, 'branch_id', old.branch_id, 'label', old.label, 'status', old.status),
            v_reason, auth.uid());
    return null;
  end if;

  if new.serial is distinct from old.serial then
    v_details := v_details || jsonb_build_object('serial', jsonb_build_object('from', old.serial, 'to', new.serial));
    v_event := 'serial_changed';
  end if;
  if new.branch_id is distinct from old.branch_id then
    v_details := v_details || jsonb_build_object('branch_id', jsonb_build_object('from', old.branch_id, 'to', new.branch_id));
    v_event := coalesce(v_event, 'moved');
  end if;
  if new.status is distinct from old.status then
    v_details := v_details || jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status));
    v_event := coalesce(v_event, case new.status when 'disabled' then 'disabled' else 'enabled' end);
  end if;
  if new.label is distinct from old.label then
    v_details := v_details || jsonb_build_object('label', jsonb_build_object('from', old.label, 'to', new.label));
    v_event := coalesce(v_event, 'relabelled');
  end if;
  if v_event is null then
    return null;
  end if;

  insert into public.biometric_device_history (organization_id, device_id, serial, event, details, reason, actor_id)
  values (new.organization_id, new.id, new.serial, v_event, v_details, v_reason, auth.uid());
  return null;
end;
$$;

drop trigger if exists biometric_devices_history on public.biometric_devices;
create trigger biometric_devices_history
  after insert or delete or update of serial, branch_id, status, label on public.biometric_devices
  for each row execute function app.biometric_devices_record_history();

-- Devices that were linked before history existed get a first entry.
insert into public.biometric_device_history (organization_id, device_id, serial, event, details, reason, actor_id, at)
select d.organization_id, d.id, d.serial, 'linked',
       jsonb_build_object('serial', d.serial, 'branch_id', d.branch_id, 'label', d.label),
       'Linked before history was recorded', null, d.created_at
  from public.biometric_devices d
 where not exists (select 1 from public.biometric_device_history h where h.device_id = d.id);

-- The gym and integration are fixed for good. The serial is fixed too, except
-- inside the admin function that changes it with a reason.
create or replace function app.biometric_devices_immutable_keys()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if new.organization_id is distinct from old.organization_id
     or new.integration_id is distinct from old.integration_id then
    raise exception 'A device cannot be moved to another gym. Unlink it and link it again.' using errcode = '42501';
  end if;
  if new.serial is distinct from old.serial
     and coalesce(current_setting('app.allow_device_serial_change', true), '') <> 'on' then
    raise exception 'A serial can only be changed with a reason, from the platform admin screen.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function app.biometric_devices_record_history() from public, anon, authenticated;
revoke execute on function app.biometric_devices_immutable_keys() from public, anon, authenticated;


-- ==================== 0124_biometric_enrollment_ids_start_at_one.sql ====================
-- 0124 — Smart Access: numbering of new enrollment IDs starts at 1 (1, 2, 3 …)
-- instead of 1001.
--
-- REQUIRES 0122. The allocator already takes the lowest free number at or above
-- the gym's enrollment_id_floor and skips every ID the ledger holds (including
-- ones seen on the device, like 9001), so only the floor changes.
--
-- Plain numbers, not zero-padded: a device may treat "0001" and "1" as two
-- different users, so padding would only ever be cosmetic and could break a
-- match. Gyms whose floor was deliberately set to something else are left alone.
alter table public.biometric_integrations
  alter column enrollment_id_floor set default 1;

update public.biometric_integrations
   set enrollment_id_floor = 1
 where enrollment_id_floor = 1001;


-- ==================== 0125_device_assigned_enrollment_ids.sql ====================
-- 0125 — Smart Access: the device decides a person's enrollment ID.
--
-- REQUIRES 0122 (queue, ledger) and 0121 (devices).
--
-- Until now MyFitDesk chose each new member's ID (the lowest number its own
-- ledger did not know) and told the device to create that user. The ledger only
-- knows people who punched, so on a device that already holds users it could pick
-- a number a real person already has, and the create command would overwrite them.
--
-- Now the device numbers new users itself, as it does when staff add someone in
-- its own menu. MyFitDesk learns the number from the device (the receiver reads it
-- from the operation log, or from a first punch) and the owner or staff link it to
-- the member.
--
--   1. queue_biometric_command no longer allocates. A member with no linked ID gets
--      a clear message instead. (Enrolling a face or fingerprint for a LINKED member
--      still works: it only changes the biometrics of the person who holds that ID.)
--   2. list_device_id_candidates(member): the IDs the device has reported that no
--      one holds, for the owner or staff of the member's branch (the ledger table
--      itself is owner-only), newest first. No serial numbers are returned.
--
-- allocate_biometric_enrollment stays in the database for IDs already allocated
-- (they keep working) but the app no longer calls it.

create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_enrollment_ids%rowtype;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text('info', null);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- The device decides a person's ID: it numbers new users itself, and MyFitDesk
    -- learns the number and links it to the member. MyFitDesk never invents one, so
    -- it can never hand out a number a person on the device already holds. A member
    -- with no linked ID has nothing to enroll yet.
    select e.essl_enrollment_id into v_enrollment
      from public.member_biometric_enrollments e
     where e.integration_id = v_dev.integration_id and e.member_id = p_member_id;
    if v_enrollment is null then
      raise exception 'This member has no device ID yet. Add them on the device, then link the number it gives them.' using errcode = '22023';
    end if;
    select * into v_ledger from public.biometric_enrollment_ids
     where integration_id = v_dev.integration_id and enrollment_id = v_enrollment;

    -- upsert_user blanks the card, password and validity of an existing user, so
    -- it is only for IDs MyFitDesk created. Biometric enrollment only changes
    -- the biometrics of the very person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    v_text := app.biometric_command_text(
      p_kind, v_enrollment,
      concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);

    -- A user MyFitDesk created has to exist on the device before it can be
    -- enrolled, so the first enrollment on a device queues the user first. The
    -- queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not exists (
         select 1 from public.biometric_device_users u
          where u.integration_id = v_dev.integration_id and u.device_serial = v_serial and u.enrollment_id = v_enrollment)
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_command_text('upsert_user', v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name)),
              auth.uid());
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  if v_credential is not null then
    perform app.biometric_set_credential(v_dev.integration_id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

create or replace function public.list_device_id_candidates(p_member_id uuid)
returns table (enrollment_id text, first_seen_at timestamptz, face_enrolled boolean)
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
begin
  select * into v_member from public.members where members.id = p_member_id;
  if not found or v_member.deleted_at is not null then
    return;
  end if;
  if auth.uid() is null
     or not (v_member.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_member.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids()))
     or not app.smart_access_active(v_member.organization_id) then
    return;
  end if;
  return query
  select l.enrollment_id, l.created_at, l.face_status = 'enrolled'
    from public.biometric_enrollment_ids l
   where l.organization_id = v_member.organization_id
     and l.holder = 'unassigned'
     and (
       app.is_owner(l.organization_id)
       or l.origin_device_serial is null
       or exists (
         select 1 from public.biometric_devices d
          where d.serial = l.origin_device_serial
            and d.organization_id = l.organization_id
            and d.branch_id = any (app.current_user_branch_ids()))
     )
   order by l.created_at desc
   limit 12;
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function public.queue_biometric_command(text, uuid, uuid, integer) from public, anon;
grant execute on function public.queue_biometric_command(text, uuid, uuid, integer) to authenticated;
revoke execute on function public.list_device_id_candidates(uuid) from public, anon;
grant execute on function public.list_device_id_candidates(uuid) to authenticated;


-- ==================== 0126_enroll_from_myfitdesk_after_reading_the_device.sql ====================
-- 0126 — Smart Access: enroll from MyFitDesk again, without ever guessing a number.
--
-- REQUIRES 0122 (ledger, queue) and 0125.
--
-- 0125 made the DEVICE choose every ID, which meant staff had to create each person on the
-- device by hand. The workflow is the other way round: add the member in MyFitDesk and
-- enroll the face from MyFitDesk. A web-started enrollment must send a number (the device
-- has no "assign the next one" command), so MyFitDesk sends the number the device would
-- have picked itself: the lowest one nobody holds. What was missing was knowing who holds
-- what, because the ledger only knew people who had punched. A real device, asked for its
-- users with DATA QUERY USERINFO, returned all 139 of them.
--
--   1. biometric_devices.users_synced_at: when a device's whole user list was last read.
--   2. A new command, sync_users (DATA QUERY USERINFO, read-only). Owner or staff of the
--      branch may queue it. The replies are recorded by the receiver as the ledger source
--      'synced'; the command completing marks the device read.
--   3. queue_biometric_command allocates again, but only after the device was read. A member
--      with no ID on an unread device gets an error (55000) and the app queues the read.
--   4. biometric_note_device_ids records which device holds each ID (biometric_device_users)
--      and takes a source, 'discovered' (a punch or an operation-log line) or 'synced' (the
--      user list). Only 'discovered' numbers are offered as "added on the device" candidates.

alter table public.biometric_devices add column if not exists users_synced_at timestamptz;

do $$
declare
  v_name text;
begin
  for v_name in
    select conname from pg_constraint
     where conrelid = 'public.biometric_device_commands'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%upsert_user%'
  loop
    execute format('alter table public.biometric_device_commands drop constraint %I', v_name);
  end loop;
  alter table public.biometric_device_commands
    add constraint biometric_device_commands_kind_check
    check (kind in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint'));

  for v_name in
    select conname from pg_constraint
     where conrelid = 'public.biometric_enrollment_ids'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%discovered%'
  loop
    execute format('alter table public.biometric_enrollment_ids drop constraint %I', v_name);
  end loop;
  alter table public.biometric_enrollment_ids
    add constraint biometric_enrollment_ids_source_check
    check (source in ('allocated', 'manual', 'discovered', 'synced'));
end;
$$;

create or replace function app.biometric_command_text(
  p_kind text,
  p_enrollment_id text,
  p_name text default null,
  p_finger_id integer default 0
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, app, pg_temp
as $$
begin
  if p_kind = 'info' then
    return 'INFO';
  end if;
  if p_kind = 'sync_users' then
    -- Read-only: the device uploads one USER line for every user it holds.
    return 'DATA QUERY USERINFO';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'Invalid enrollment ID' using errcode = '22023';
  end if;
  if p_kind = 'query_user' then
    return 'DATA QUERY USERINFO PIN=' || p_enrollment_id;
  elsif p_kind = 'upsert_user' then
    -- Creates the user. It blanks card, password and validity, so it is only
    -- ever queued for IDs MyFitDesk allocated itself.
    return 'DATA UPDATE USERINFO PIN=' || p_enrollment_id
      || E'\tName=' || app.biometric_safe_name(p_name)
      || E'\tPri=0\tPasswd=\tCard=\tGrp=1\tTZ=0000000100000000\tVerify=0\tViceCard=\tStartDatetime=0\tEndDatetime=0';
  elsif p_kind = 'enroll_face' then
    return 'ENROLL_BIO TYPE=9' || E'\tNO=0\tPIN=' || p_enrollment_id || E'\tRETRY=3\tOVERWRITE=1';
  elsif p_kind = 'enroll_fingerprint' then
    if p_finger_id is null or p_finger_id not between 0 and 9 then
      raise exception 'Finger number must be 0 to 9' using errcode = '22023';
    end if;
    return 'ENROLL_FP PIN=' || p_enrollment_id || E'\tFID=' || p_finger_id || E'\tRETRY=3\tOVERWRITE=1';
  end if;
  raise exception 'Unsupported command' using errcode = '22023';
end;
$$;

create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_enrollment_ids%rowtype;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text('info', null);
  elsif p_kind = 'sync_users' then
    -- Reading the device's users changes nothing on it, so staff of the branch may ask.
    v_text := app.biometric_command_text('sync_users', null);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- A member's ID is the number MyFitDesk gives them the first time anything is
    -- queued for them: the lowest number nobody holds, which is what the device itself
    -- would pick. "Nobody holds" has to mean nobody on the DEVICE, and the ledger only
    -- knows people who punched or were seen in its operation log, so a device's whole
    -- user list must have been read first. Without that, the number could belong to a
    -- person already on the device and the create command would overwrite them.
    select e.essl_enrollment_id into v_enrollment
      from public.member_biometric_enrollments e
     where e.integration_id = v_dev.integration_id and e.member_id = p_member_id;
    if v_enrollment is null then
      if v_dev.users_synced_at is null
         or exists (
           select 1 from public.biometric_device_commands c
            where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
              and c.kind = 'sync_users' and c.status in ('queued', 'sent')) then
        raise exception 'MyFitDesk is reading the users on this device so it can pick a number nobody has. Try again in a minute.' using errcode = '55000';
      end if;
      v_enrollment := (public.allocate_biometric_enrollment(p_member_id, p_device_id) ->> 'enrollment_id');
    end if;
    select * into v_ledger from public.biometric_enrollment_ids
     where integration_id = v_dev.integration_id and enrollment_id = v_enrollment;

    -- upsert_user blanks the card, password and validity of an existing user, so
    -- it is only for IDs MyFitDesk created. Biometric enrollment only changes
    -- the biometrics of the very person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    v_text := app.biometric_command_text(
      p_kind, v_enrollment,
      concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);

    -- A user MyFitDesk created has to exist on the device before it can be
    -- enrolled, so the first enrollment on a device queues the user first. The
    -- queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not exists (
         select 1 from public.biometric_device_users u
          where u.integration_id = v_dev.integration_id and u.device_serial = v_serial and u.enrollment_id = v_enrollment)
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_command_text('upsert_user', v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name)),
              auth.uid());
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  if v_credential is not null then
    perform app.biometric_set_credential(v_dev.integration_id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

create or replace function public.complete_biometric_command(
  p_serial text,
  p_device_cmd_id bigint,
  p_return_code integer,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean := p_return_code = 0;
  v_credential text;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(p_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  -- The users arrive in uploads BEFORE the device reports the command done, so by now the
  -- ledger holds them: the device's list has been read.
  if v_ok and v_cmd.kind = 'sync_users' then
    update public.biometric_devices set users_synced_at = now() where serial = v_serial;
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

drop function if exists public.biometric_note_device_ids(text, text[]);
create or replace function public.biometric_note_device_ids(p_serial text, p_pins text[], p_source text default 'discovered')
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_added integer := 0;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or p_pins is null then
    return 0;
  end if;
  if p_source not in ('discovered', 'synced') then
    raise exception 'Unknown source' using errcode = '22023';
  end if;
  if coalesce(array_length(p_pins, 1), 0) > 1000 then
    raise exception 'At most 1000 IDs per call' using errcode = '22023';
  end if;

  with ins as (
    insert into public.biometric_enrollment_ids
      (organization_id, integration_id, enrollment_id, holder, source, origin_device_serial)
    select distinct v_dev.organization_id, v_dev.integration_id, btrim(p), 'unassigned', p_source, v_serial
      from unnest(p_pins) p
     where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    on conflict (integration_id, enrollment_id) do nothing
    returning 1
  )
  select count(*) into v_added from ins;

  -- This device holds every one of these IDs, new to the ledger or not.
  insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
  select distinct v_dev.organization_id, v_dev.integration_id, v_serial, btrim(p)
    from unnest(p_pins) p
   where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
  on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  return v_added;
end;
$$;

create or replace function public.list_device_id_candidates(p_member_id uuid)
returns table (enrollment_id text, first_seen_at timestamptz, face_enrolled boolean)
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
begin
  select * into v_member from public.members where members.id = p_member_id;
  if not found or v_member.deleted_at is not null then
    return;
  end if;
  if auth.uid() is null
     or not (v_member.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_member.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids()))
     or not app.smart_access_active(v_member.organization_id) then
    return;
  end if;
  return query
  select l.enrollment_id, l.created_at, l.face_status = 'enrolled'
    from public.biometric_enrollment_ids l
   where l.organization_id = v_member.organization_id
     and l.holder = 'unassigned'
     and l.source = 'discovered'
     and (
       app.is_owner(l.organization_id)
       or l.origin_device_serial is null
       or exists (
         select 1 from public.biometric_devices d
          where d.serial = l.origin_device_serial
            and d.organization_id = l.organization_id
            and d.branch_id = any (app.current_user_branch_ids()))
     )
   order by l.created_at desc
   limit 12;
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function app.biometric_command_text(text, text, text, integer) from public, anon, authenticated;
revoke execute on function public.queue_biometric_command(text, uuid, uuid, integer) from public, anon;
grant execute on function public.queue_biometric_command(text, uuid, uuid, integer) to authenticated;
revoke execute on function public.complete_biometric_command(text, bigint, integer, text) from public, anon, authenticated;
grant execute on function public.complete_biometric_command(text, bigint, integer, text) to service_role;
revoke execute on function public.biometric_note_device_ids(text, text[], text) from public, anon, authenticated;
grant execute on function public.biometric_note_device_ids(text, text[], text) to service_role;
revoke execute on function public.list_device_id_candidates(uuid) from public, anon;
grant execute on function public.list_device_id_candidates(uuid) to authenticated;


-- ==================== 0127_prepare_device_for_enrollment.sql ====================
-- 0127 — Smart Access: read a device's users in the background, before anyone presses enroll.
--
-- REQUIRES 0126 (sync_users, users_synced_at).
--
-- The first enrollment on a device had to wait for MyFitDesk to read the device's users
-- (a minute or two) before it could pick a number. This lets the member page ask for that
-- read the moment it opens, so by the time someone presses enroll it is already done, and
-- keeps the read from going stale (a read older than 12 hours is refreshed).
--
-- prepare_device_for_enrollment(device): for the owner or staff of the device's branch. Queues
-- one sync_users command unless the device was read in the last 12 hours or a read is already
-- waiting. Returns true when it queued one. Everything else is unchanged: allocation still
-- needs the device to have been read at least once.

create or replace function public.prepare_device_for_enrollment(p_device_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    return false;
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id)
     or not app.smart_access_active(v_dev.organization_id) then
    return false;
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    return false;
  end if;
  if v_dev.users_synced_at is not null and v_dev.users_synced_at > now() - interval '12 hours' then
    return false;
  end if;
  if exists (
    select 1 from public.biometric_device_commands c
     where c.integration_id = v_dev.integration_id and c.device_serial = v_dev.serial
       and c.kind = 'sync_users' and c.status in ('queued', 'sent')) then
    return false;
  end if;

  insert into public.biometric_device_commands
    (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
  values (v_dev.organization_id, v_dev.integration_id, v_dev.serial, 'sync_users', null, null,
          app.biometric_command_text('sync_users', null), auth.uid());
  return true;
exception when unique_violation then
  return false;
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function public.prepare_device_for_enrollment(uuid) from public, anon;
grant execute on function public.prepare_device_for_enrollment(uuid) to authenticated;


-- ==================== 0128_signal_relay_front_desk.sql ====================
-- 0128 — Smart Access: tell the relay's front desk the moment a command is queued.
--
-- REQUIRES 0122 (the command queue). Needs the pg_net extension (already used by the WhatsApp
-- dispatch) and two Vault secrets, set once by the owner:
--   essl_desk_url      https://push.myfitdesk.app
--   essl_desk_secret   the same value as the relay's DESK_SECRET
--
-- The relay answers a device's routine check-ins itself, so a device can call every few
-- seconds without using the app. It forwards a check-in when it knows there is work. This is
-- how it finds out: after every insert of a queued command, the database posts the device's
-- serial to the relay's /_desk/signal endpoint. Doing it here (not in the app) covers every
-- way a command can be queued: the enroll button, the background read, and a manual insert.
--
-- It is best effort and never blocks or fails the insert: with the secrets missing, pg_net
-- unavailable or the relay down, nothing happens, and the relay's own once-a-minute heartbeat
-- still hands the command over (as slowly as it always was).

create or replace function app.signal_device_desk()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_url text;
  v_secret text;
begin
  if new.status <> 'queued' then
    return null;
  end if;
  begin
    select rtrim(decrypted_secret, '/') into v_url from vault.decrypted_secrets where name = 'essl_desk_url';
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'essl_desk_secret';
    if nullif(trim(coalesce(v_url, '')), '') is null or nullif(trim(coalesce(v_secret, '')), '') is null then
      return null;
    end if;
    perform net.http_post(
      url := v_url || '/_desk/signal',
      body := jsonb_build_object('serial', new.device_serial),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-desk-secret', v_secret),
      timeout_milliseconds := 5000);
  exception when others then
    -- Never let a transport or configuration fault stop a command from being queued, and
    -- never write the exception text anywhere: it could carry the secret.
    null;
  end;
  return null;
end;
$$;

drop trigger if exists signal_device_desk on public.biometric_device_commands;
create trigger signal_device_desk
  after insert on public.biometric_device_commands
  for each row execute function app.signal_device_desk();

revoke execute on function app.signal_device_desk() from public, anon, authenticated;


-- ==================== 0129_failed_reenroll_keeps_credential.sql ====================
-- ═══════════════════════════════════════════════════════════════════════
-- 0129 — Smart Access: a failed re-enroll no longer erases a credential that was already enrolled.
--
-- REQUIRES 0122 (biometric_enrollment_ids, app.biometric_set_credential).
--
-- Re-enrolling a face or fingerprint replaces the stored one only when the device succeeds. When the
-- device failed (or never answered), the ledger was overwritten with status 'failed', so the member
-- looked un-enrolled even though their earlier enrollment was still on the device. The panel then
-- offered "Enroll" as if nothing was stored, and anything reading face_status = 'enrolled'
-- (the numbers the device reported, for one) stopped seeing it.
--
-- A credential that has ever succeeded has its *_enrolled_at stamped, and only a success stamps it.
-- So a failure on such a credential now keeps status 'enrolled' and records that the latest attempt
-- failed in *_retry_failed_at (cleared by the next attempt or a success). A credential that was never
-- enrolled still goes to 'failed', exactly as before. Rows already left 'failed' over an enrolled
-- credential are put back.

alter table public.biometric_enrollment_ids
  add column if not exists face_retry_failed_at timestamptz,
  add column if not exists fingerprint_retry_failed_at timestamptz;

create or replace function app.biometric_set_credential(
  p_integration uuid,
  p_enrollment_id text,
  p_credential text,
  p_status text,
  p_stamp boolean default false
)
returns void
language sql
set search_path = public, app, pg_temp
as $$
  update public.biometric_enrollment_ids
     set face_status = case when p_credential = 'face'
           then case when p_status = 'failed' and face_enrolled_at is not null then 'enrolled' else p_status end
           else face_status end,
         face_enrolled_at = case when p_credential = 'face' and p_stamp then now() else face_enrolled_at end,
         face_retry_failed_at = case when p_credential = 'face'
           then case when p_status = 'failed' and face_enrolled_at is not null then now()
                     when p_status = 'pending' or p_stamp then null
                     else face_retry_failed_at end
           else face_retry_failed_at end,
         fingerprint_status = case when p_credential = 'fingerprint'
           then case when p_status = 'failed' and fingerprint_enrolled_at is not null then 'enrolled' else p_status end
           else fingerprint_status end,
         fingerprint_enrolled_at = case when p_credential = 'fingerprint' and p_stamp then now() else fingerprint_enrolled_at end,
         fingerprint_retry_failed_at = case when p_credential = 'fingerprint'
           then case when p_status = 'failed' and fingerprint_enrolled_at is not null then now()
                     when p_status = 'pending' or p_stamp then null
                     else fingerprint_retry_failed_at end
           else fingerprint_retry_failed_at end
   where integration_id = p_integration and enrollment_id = p_enrollment_id;
$$;

-- Put back what earlier failures already overwrote.
update public.biometric_enrollment_ids
   set face_status = 'enrolled', face_retry_failed_at = coalesce(face_retry_failed_at, now())
 where face_status = 'failed' and face_enrolled_at is not null;
update public.biometric_enrollment_ids
   set fingerprint_status = 'enrolled', fingerprint_retry_failed_at = coalesce(fingerprint_retry_failed_at, now())
 where fingerprint_status = 'failed' and fingerprint_enrolled_at is not null;


-- ==================== 0130_remove_archived_members_from_the_device.sql ====================
-- ═══════════════════════════════════════════════════════════════════════
-- 0130 — Smart Access: archiving a member removes them from the door device.
--
-- REQUIRES 0122 (command queue, ledger) and 0126 (the queue and result functions as they stand).
--
-- Archiving a member (members.deleted_at) only hid them in MyFitDesk. Their face stayed on the
-- device and still opened the door. Now archiving queues `DATA DELETE USERINFO PIN=<id>` for the
-- ID MyFitDesk gave them, on every device known to hold it, and restoring a member before the
-- device collected the command cancels it.
--
-- Why a trigger and not the app: every way a member can be archived (the web, the Android API,
-- the admin app, a SQL fix) goes through members.deleted_at. A trigger covers them all and
-- commits with the archive. It can never stop an archive: a fault is raised as a warning only.
--
-- Safety, in the order it matters:
--   * Clients still cannot queue a delete. queue_biometric_command does not know the kind;
--     only this trigger writes one, from the ID mapped to the archived member.
--   * The ID must still be held by that member in the ledger, so a staff ID or an ID given to
--     someone else is never deleted.
--   * The scope of `DATA DELETE USERINFO` was proven on the real device first
--     (scripts/device-delete-user-test.mjs): it removed only the named user.
--   * A delete is the one command that must not quietly lapse, because the archived member could
--     still get in. It waits up to 30 days (other commands: 24 hours), and a device that takes
--     it but never answers is asked again, up to 5 times.
--   * When the device confirms, MyFitDesk forgets what it knew: the device no longer holds the
--     ID and the face, fingerprint and card are marked not enrolled. The ID stays with the
--     member (history keeps its owner, and the number is never given to anyone else), so a
--     restored member is enrolled again from the same screen as a new one.
--
-- Not covered: freezing a membership. Nothing sent over push has blocked a face on this
-- firmware, so a freeze does not touch the device (SMART-ACCESS.md).

-- ───────────────────────────────────────────────────────────────────────
-- 1. The new kind.
-- ───────────────────────────────────────────────────────────────────────
do $$
declare
  v_name text;
begin
  for v_name in
    select conname from pg_constraint
     where conrelid = 'public.biometric_device_commands'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%upsert_user%'
  loop
    execute format('alter table public.biometric_device_commands drop constraint %I', v_name);
  end loop;
  alter table public.biometric_device_commands
    add constraint biometric_device_commands_kind_check
    check (kind in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint', 'delete_user'));
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 2. Its text. Still the only place a device command is written.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.biometric_command_text(
  p_kind text,
  p_enrollment_id text,
  p_name text default null,
  p_finger_id integer default 0
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, app, pg_temp
as $$
begin
  if p_kind = 'info' then
    return 'INFO';
  end if;
  if p_kind = 'sync_users' then
    -- Read-only: the device uploads one USER line for every user it holds.
    return 'DATA QUERY USERINFO';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'Invalid enrollment ID' using errcode = '22023';
  end if;
  if p_kind = 'query_user' then
    return 'DATA QUERY USERINFO PIN=' || p_enrollment_id;
  elsif p_kind = 'delete_user' then
    -- One user, named by PIN, and nothing else on the line. Written only by the archive trigger.
    return 'DATA DELETE USERINFO PIN=' || p_enrollment_id;
  elsif p_kind = 'upsert_user' then
    -- Creates the user. It blanks card, password and validity, so it is only
    -- ever queued for IDs MyFitDesk allocated itself.
    return 'DATA UPDATE USERINFO PIN=' || p_enrollment_id
      || E'\tName=' || app.biometric_safe_name(p_name)
      || E'\tPri=0\tPasswd=\tCard=\tGrp=1\tTZ=0000000100000000\tVerify=0\tViceCard=\tStartDatetime=0\tEndDatetime=0';
  elsif p_kind = 'enroll_face' then
    return 'ENROLL_BIO TYPE=9' || E'\tNO=0\tPIN=' || p_enrollment_id || E'\tRETRY=3\tOVERWRITE=1';
  elsif p_kind = 'enroll_fingerprint' then
    if p_finger_id is null or p_finger_id not between 0 and 9 then
      raise exception 'Finger number must be 0 to 9' using errcode = '22023';
    end if;
    return 'ENROLL_FP PIN=' || p_enrollment_id || E'\tFID=' || p_finger_id || E'\tRETRY=3\tOVERWRITE=1';
  end if;
  raise exception 'Unsupported command' using errcode = '22023';
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 3. The trigger: archive removes, restore (before pickup) cancels.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.biometric_member_archive_sync()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_map record;
  v_cancel record;
  v_serial text;
begin
  begin
    if old.deleted_at is null and new.deleted_at is not null then
      -- ARCHIVED. A gym without an active Smart Access has no device to talk to.
      if not app.smart_access_active(new.organization_id) then
        return null;
      end if;
      -- Only IDs the ledger still says this member holds.
      for v_map in
        select m.integration_id, m.essl_enrollment_id
          from public.member_biometric_enrollments m
          join public.biometric_enrollment_ids l
            on l.integration_id = m.integration_id and l.enrollment_id = m.essl_enrollment_id
         where m.member_id = new.id and l.holder = 'member' and l.member_id = new.id
      loop
        -- Anything still waiting to put this person on a device is pointless now.
        for v_cancel in
          update public.biometric_device_commands c
             set status = 'cancelled', completed_at = now(), result_detail = 'The member was archived.'
           where c.integration_id = v_map.integration_id and c.enrollment_id = v_map.essl_enrollment_id
             and c.status = 'queued' and c.kind in ('upsert_user', 'enroll_face', 'enroll_fingerprint')
          returning c.integration_id, c.enrollment_id, c.kind
        loop
          if app.biometric_credential_of(v_cancel.kind) is not null then
            perform app.biometric_revert_credential(v_cancel.integration_id, v_cancel.enrollment_id,
              app.biometric_credential_of(v_cancel.kind));
          end if;
        end loop;

        -- Every active device known to hold the ID. If none is known to, the active devices of
        -- the member's branch (deleting an ID a device does not hold changes nothing).
        for v_serial in
          select d.serial
            from public.biometric_devices d
           where d.integration_id = v_map.integration_id and d.status = 'active'
             and (
               exists (select 1 from public.biometric_device_users u
                        where u.integration_id = d.integration_id and u.device_serial = d.serial
                          and u.enrollment_id = v_map.essl_enrollment_id)
               or (
                 not exists (select 1 from public.biometric_device_users u
                              where u.integration_id = v_map.integration_id
                                and u.enrollment_id = v_map.essl_enrollment_id)
                 and d.branch_id = new.branch_id
               )
             )
        loop
          begin
            insert into public.biometric_device_commands
              (organization_id, integration_id, device_serial, kind, enrollment_id, member_id,
               command_text, requested_by, expires_at)
            values (new.organization_id, v_map.integration_id, v_serial, 'delete_user', v_map.essl_enrollment_id, new.id,
                    app.biometric_command_text('delete_user', v_map.essl_enrollment_id),
                    auth.uid(), now() + interval '30 days');
          exception when unique_violation then
            null; -- already waiting for this device
          end;
        end loop;
      end loop;

    elsif old.deleted_at is not null and new.deleted_at is null then
      -- RESTORED before the device collected the delete: the member keeps their place on it.
      update public.biometric_device_commands c
         set status = 'cancelled', completed_at = now(), result_detail = 'The member was restored.'
       where c.member_id = new.id and c.kind = 'delete_user' and c.status = 'queued';
    end if;
  exception when others then
    -- Never let the device side stop a member being archived or restored.
    raise warning 'biometric_member_archive_sync failed for member %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists biometric_member_archive_sync on public.members;
create trigger biometric_member_archive_sync
  after update of deleted_at on public.members
  for each row
  when (old.deleted_at is distinct from new.deleted_at)
  execute function app.biometric_member_archive_sync();

-- ───────────────────────────────────────────────────────────────────────
-- 4. The device: a delete the device took but never answered is asked again.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  -- A delete must not quietly lapse: ask again rather than expire it.
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'delete_user' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_credential(v_stale.integration_id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_credential(v_stale.integration_id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

create or replace function public.complete_biometric_command(
  p_serial text,
  p_device_cmd_id bigint,
  p_return_code integer,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean := p_return_code = 0;
  v_credential text;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(p_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  -- The device no longer holds this ID. Once no device does, the biometrics are gone too. The ID
  -- itself stays with the member.
  if v_ok and v_cmd.kind = 'delete_user' then
    delete from public.biometric_device_users
     where integration_id = v_cmd.integration_id and device_serial = v_serial and enrollment_id = v_cmd.enrollment_id;
    if not exists (select 1 from public.biometric_device_users
                    where integration_id = v_cmd.integration_id and enrollment_id = v_cmd.enrollment_id) then
      update public.biometric_enrollment_ids
         set face_status = 'none', face_enrolled_at = null, face_retry_failed_at = null,
             fingerprint_status = 'none', fingerprint_enrolled_at = null, fingerprint_retry_failed_at = null,
             card_status = 'none', card_enrolled_at = null
       where integration_id = v_cmd.integration_id and enrollment_id = v_cmd.enrollment_id;
    end if;
  end if;

  -- The users arrive in uploads BEFORE the device reports the command done, so by now the
  -- ledger holds them: the device's list has been read.
  if v_ok and v_cmd.kind = 'sync_users' then
    update public.biometric_devices set users_synced_at = now() where serial = v_serial;
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function app.biometric_command_text(text, text, text, integer) from public, anon, authenticated;
revoke execute on function app.biometric_member_archive_sync() from public, anon, authenticated;
revoke execute on function public.claim_next_biometric_command(text) from public, anon, authenticated;
grant execute on function public.claim_next_biometric_command(text) to service_role;
revoke execute on function public.complete_biometric_command(text, bigint, integer, text) from public, anon, authenticated;
grant execute on function public.complete_biometric_command(text, bigint, integer, text) to service_role;


-- ==================== 0131_access_control_mode_commands.sql ====================
-- ═══════════════════════════════════════════════════════════════════════
-- 0131 — Smart Access: the command queue speaks the device's door-control ("AC Push") mode.
--
-- REQUIRES 0122, 0126, 0127 and 0130 (the queue, the read-the-device step, and archive-removes).
--
-- The queue was written for the attendance-only mode ("T&A Push"). The test device can be switched
-- to door-control mode, which is the only one where the door enforces a membership end date. It
-- speaks a different command language (measured on the real device, 2026-10-24/25):
--
--     create a person      DATA UPDATE user CardNo=⇥Pin=…⇥Password=⇥Group=1⇥StartTime=0⇥EndTime=0⇥Name=…⇥Privilege=0
--     let them open door   DATA UPDATE userauthorize Pin=…⇥AuthorizeTimezoneId=1⇥AuthorizeDoorId=1
--                          (without this a recognised face is refused: event 23)
--     capture a face       ENROLL_BIO TYPE=9⇥NO=0⇥PIN=…⇥RETRY=3⇥OVERWRITE=1   (same as before; the relay
--                          hands the captured face back, see workers/essl-relay)
--     read the users       DATA QUERY tablename=user,fielddesc=*,filter=*      (Return = how many rows)
--     remove a person      DATA DELETE user Pin=…   and   DATA DELETE userauthorize Pin=…
--
--   1. biometric_devices.push_dialect ('tna' default | 'acc'): which language the device speaks. The
--      receiver records it from the handshake (DeviceType=acc), so nothing has to be configured.
--   2. Two command kinds that only the queue itself writes: authorize_user and delete_authorization.
--      A person created in door-control mode needs both rows, so queueing a user also queues the
--      authorization right after it (the queue runs them one at a time, in order).
--   3. app.biometric_command_text_for(dialect, …): the one place a command is written for either
--      language. The T&A text still comes from app.biometric_command_text, unchanged.
--   4. queue_biometric_command and prepare_device_for_enrollment write the text for the device's own
--      language. Fingerprint enrollment is refused for a door-control device: the command that works
--      in that mode is not known yet (ENROLL_FP answers -725 there).
--   5. complete_biometric_command: a face enrolment the device refused because it had only just
--      reconnected (-12) is queued again, up to 4 tries in all; "already on the device" (5) and
--      "nobody presented a face in time" (6) get a sentence a person can act on; and a read command
--      counts as done whenever the device answers with a row count (0 or more).
--   6. The archive trigger removes the person AND their door authorization on a door-control device.
--
-- What it does not do: it does not set a membership end date on the device (the door enforces
-- EndTime, proven 2026-10-24, but sending it on every sale and renewal is a separate piece).

-- ───────────────────────────────────────────────────────────────────────
-- 1. The language each device speaks.
-- ───────────────────────────────────────────────────────────────────────
alter table public.biometric_devices
  add column if not exists push_dialect text not null default 'tna';
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.biometric_devices'::regclass and conname = 'biometric_devices_push_dialect_check') then
    alter table public.biometric_devices
      add constraint biometric_devices_push_dialect_check check (push_dialect in ('tna', 'acc'));
  end if;
end;
$$;

create or replace function public.biometric_device_note_dialect(p_serial text, p_dialect text)
returns boolean
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_changed integer;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_dialect is null or p_dialect not in ('tna', 'acc') then
    raise exception 'Unknown device mode' using errcode = '22023';
  end if;
  update public.biometric_devices set push_dialect = p_dialect
   where serial = v_serial and push_dialect is distinct from p_dialect;
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 2. The two kinds only the queue writes.
-- ───────────────────────────────────────────────────────────────────────
do $$
declare
  v_name text;
begin
  for v_name in
    select conname from pg_constraint
     where conrelid = 'public.biometric_device_commands'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%upsert_user%'
  loop
    execute format('alter table public.biometric_device_commands drop constraint %I', v_name);
  end loop;
  alter table public.biometric_device_commands
    add constraint biometric_device_commands_kind_check
    check (kind in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint',
                    'delete_user', 'authorize_user', 'delete_authorization'));
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 3. The command text, for either language. Still the only place a device command is written.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.biometric_command_text_for(
  p_dialect text,
  p_kind text,
  p_enrollment_id text,
  p_name text default null,
  p_finger_id integer default 0
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, app, pg_temp
as $$
begin
  if coalesce(p_dialect, 'tna') <> 'acc' then
    return app.biometric_command_text(p_kind, p_enrollment_id, p_name, p_finger_id);
  end if;

  if p_kind = 'info' then
    return 'INFO';
  end if;
  if p_kind = 'sync_users' then
    -- Read-only. The rows arrive on /iclock/querydata; the command's Return is how many there are.
    return 'DATA QUERY tablename=user,fielddesc=*,filter=*';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'Invalid enrollment ID' using errcode = '22023';
  end if;
  if p_kind = 'query_user' then
    return 'DATA QUERY tablename=user,fielddesc=*,filter=Pin=' || p_enrollment_id;
  elsif p_kind = 'upsert_user' then
    -- Group 1 is what ties a person to the door rules (group 0 is refused, event 48). No end date
    -- (0 = none). Only ever queued for IDs MyFitDesk allocated itself.
    return 'DATA UPDATE user CardNo=' || E'\tPin=' || p_enrollment_id
      || E'\tPassword=\tGroup=1\tStartTime=0\tEndTime=0\tName=' || app.biometric_safe_name(p_name)
      || E'\tPrivilege=0';
  elsif p_kind = 'authorize_user' then
    -- Time zone 1 and door 1: the one door of this hardware. Without this row a recognised face is refused.
    return 'DATA UPDATE userauthorize Pin=' || p_enrollment_id || E'\tAuthorizeTimezoneId=1\tAuthorizeDoorId=1';
  elsif p_kind = 'delete_user' then
    return 'DATA DELETE user Pin=' || p_enrollment_id;
  elsif p_kind = 'delete_authorization' then
    return 'DATA DELETE userauthorize Pin=' || p_enrollment_id;
  elsif p_kind = 'enroll_face' then
    return 'ENROLL_BIO TYPE=9' || E'\tNO=0\tPIN=' || p_enrollment_id || E'\tRETRY=3\tOVERWRITE=1';
  elsif p_kind = 'enroll_fingerprint' then
    raise exception 'Fingerprint enrollment from MyFitDesk is not available on this device mode yet. Enroll the fingerprint on the device itself.' using errcode = '22023';
  end if;
  raise exception 'Unsupported command' using errcode = '22023';
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 4. Queueing, in the device's own language.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_enrollment_ids%rowtype;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    -- Reading the device's users changes nothing on it, so staff of the branch may ask.
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'sync_users', null);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- A member's ID is the number MyFitDesk gives them the first time anything is queued for them:
    -- the lowest number nobody holds. "Nobody holds" has to mean nobody on the DEVICE, so the
    -- device's whole user list must have been read first (see 0126).
    select e.essl_enrollment_id into v_enrollment
      from public.member_biometric_enrollments e
     where e.integration_id = v_dev.integration_id and e.member_id = p_member_id;
    if v_enrollment is null then
      if v_dev.users_synced_at is null
         or exists (
           select 1 from public.biometric_device_commands c
            where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
              and c.kind = 'sync_users' and c.status in ('queued', 'sent')) then
        raise exception 'MyFitDesk is reading the users on this device so it can pick a number nobody has. Try again in a minute.' using errcode = '55000';
      end if;
      v_enrollment := (public.allocate_biometric_enrollment(p_member_id, p_device_id) ->> 'enrollment_id');
    end if;
    select * into v_ledger from public.biometric_enrollment_ids
     where integration_id = v_dev.integration_id and enrollment_id = v_enrollment;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    v_text := app.biometric_command_text_for(
      v_dev.push_dialect, p_kind, v_enrollment,
      concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not exists (
         select 1 from public.biometric_device_users u
          where u.integration_id = v_dev.integration_id and u.device_serial = v_serial and u.enrollment_id = v_enrollment)
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_command_text_for(v_dev.push_dialect, 'upsert_user', v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name)),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_credential(v_dev.integration_id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

create or replace function public.prepare_device_for_enrollment(p_device_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    return false;
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id)
     or not app.smart_access_active(v_dev.organization_id) then
    return false;
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    return false;
  end if;
  if v_dev.users_synced_at is not null and v_dev.users_synced_at > now() - interval '12 hours' then
    return false;
  end if;
  if exists (
    select 1 from public.biometric_device_commands c
     where c.integration_id = v_dev.integration_id and c.device_serial = v_dev.serial
       and c.kind = 'sync_users' and c.status in ('queued', 'sent')) then
    return false;
  end if;

  insert into public.biometric_device_commands
    (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
  values (v_dev.organization_id, v_dev.integration_id, v_dev.serial, 'sync_users', null, null,
          app.biometric_command_text_for(v_dev.push_dialect, 'sync_users', null), auth.uid());
  return true;
exception when unique_violation then
  return false;
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 5. The device's answer.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.complete_biometric_command(
  p_serial text,
  p_device_cmd_id bigint,
  p_return_code integer,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean;
  v_credential text;
  v_detail text := p_detail;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  -- A read answers with how many rows it found (0 or more); everything else answers 0 for success.
  v_ok := case when v_cmd.kind in ('sync_users', 'query_user') then p_return_code >= 0 else p_return_code = 0 end;

  -- A face enrolment the device refused because it had only just reconnected is simply asked again,
  -- a few seconds later (the device checks in every few seconds), up to 4 tries in all.
  if v_cmd.kind = 'enroll_face' and p_return_code = -12 and v_cmd.attempts < 4 then
    update public.biometric_device_commands
       set status = 'queued', sent_at = null, result_code = p_return_code,
           result_detail = 'The device was busy; trying again.'
     where id = v_cmd.id;
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id, 'face', 'pending');
    return jsonb_build_object('found', true, 'status', 'queued', 'changed', true);
  end if;

  if v_cmd.kind = 'enroll_face' and not v_ok then
    v_detail := coalesce(
      case p_return_code
        when 5 then 'This face is already on the device under another ID.'
        when 6 then 'Nobody presented a face in time. Ask the member to look at the device and try again.'
        when -12 then 'The device was busy. Try again in a moment.'
      end,
      p_detail);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(v_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  -- The device no longer holds this ID. Once no device does, the biometrics are gone too. The ID
  -- itself stays with the member.
  if v_ok and v_cmd.kind = 'delete_user' then
    delete from public.biometric_device_users
     where integration_id = v_cmd.integration_id and device_serial = v_serial and enrollment_id = v_cmd.enrollment_id;
    if not exists (select 1 from public.biometric_device_users
                    where integration_id = v_cmd.integration_id and enrollment_id = v_cmd.enrollment_id) then
      update public.biometric_enrollment_ids
         set face_status = 'none', face_enrolled_at = null, face_retry_failed_at = null,
             fingerprint_status = 'none', fingerprint_enrolled_at = null, fingerprint_retry_failed_at = null,
             card_status = 'none', card_enrolled_at = null
       where integration_id = v_cmd.integration_id and enrollment_id = v_cmd.enrollment_id;
    end if;
  end if;

  -- The users arrive in uploads BEFORE the device reports the command done, so by now the
  -- ledger holds them: the device's list has been read.
  if v_ok and v_cmd.kind = 'sync_users' then
    update public.biometric_devices set users_synced_at = now() where serial = v_serial;
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 6. Archiving removes the person, and on a door-control device their door permission too.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.biometric_member_archive_sync()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_map record;
  v_cancel record;
  v_dev record;
begin
  begin
    if old.deleted_at is null and new.deleted_at is not null then
      -- ARCHIVED. A gym without an active Smart Access has no device to talk to.
      if not app.smart_access_active(new.organization_id) then
        return null;
      end if;
      -- Only IDs the ledger still says this member holds.
      for v_map in
        select m.integration_id, m.essl_enrollment_id
          from public.member_biometric_enrollments m
          join public.biometric_enrollment_ids l
            on l.integration_id = m.integration_id and l.enrollment_id = m.essl_enrollment_id
         where m.member_id = new.id and l.holder = 'member' and l.member_id = new.id
      loop
        -- Anything still waiting to put this person on a device is pointless now.
        for v_cancel in
          update public.biometric_device_commands c
             set status = 'cancelled', completed_at = now(), result_detail = 'The member was archived.'
           where c.integration_id = v_map.integration_id and c.enrollment_id = v_map.essl_enrollment_id
             and c.status = 'queued' and c.kind in ('upsert_user', 'authorize_user', 'enroll_face', 'enroll_fingerprint')
          returning c.integration_id, c.enrollment_id, c.kind
        loop
          if app.biometric_credential_of(v_cancel.kind) is not null then
            perform app.biometric_revert_credential(v_cancel.integration_id, v_cancel.enrollment_id,
              app.biometric_credential_of(v_cancel.kind));
          end if;
        end loop;

        -- Every active device known to hold the ID. If none is known to, the active devices of
        -- the member's branch (deleting an ID a device does not hold changes nothing).
        for v_dev in
          select d.serial, d.push_dialect
            from public.biometric_devices d
           where d.integration_id = v_map.integration_id and d.status = 'active'
             and (
               exists (select 1 from public.biometric_device_users u
                        where u.integration_id = d.integration_id and u.device_serial = d.serial
                          and u.enrollment_id = v_map.essl_enrollment_id)
               or (
                 not exists (select 1 from public.biometric_device_users u
                              where u.integration_id = v_map.integration_id
                                and u.enrollment_id = v_map.essl_enrollment_id)
                 and d.branch_id = new.branch_id
               )
             )
        loop
          begin
            insert into public.biometric_device_commands
              (organization_id, integration_id, device_serial, kind, enrollment_id, member_id,
               command_text, requested_by, expires_at)
            values (new.organization_id, v_map.integration_id, v_dev.serial, 'delete_user', v_map.essl_enrollment_id, new.id,
                    app.biometric_command_text_for(v_dev.push_dialect, 'delete_user', v_map.essl_enrollment_id),
                    auth.uid(), now() + interval '30 days');
          exception when unique_violation then
            null; -- already waiting for this device
          end;
          if v_dev.push_dialect = 'acc' then
            begin
              insert into public.biometric_device_commands
                (organization_id, integration_id, device_serial, kind, enrollment_id, member_id,
                 command_text, requested_by, expires_at)
              values (new.organization_id, v_map.integration_id, v_dev.serial, 'delete_authorization', v_map.essl_enrollment_id, new.id,
                      app.biometric_command_text_for('acc', 'delete_authorization', v_map.essl_enrollment_id),
                      auth.uid(), now() + interval '30 days');
            exception when unique_violation then
              null;
            end;
          end if;
        end loop;
      end loop;

    elsif old.deleted_at is not null and new.deleted_at is null then
      -- RESTORED before the device collected the delete: the member keeps their place on it.
      update public.biometric_device_commands c
         set status = 'cancelled', completed_at = now(), result_detail = 'The member was restored.'
       where c.member_id = new.id and c.kind in ('delete_user', 'delete_authorization') and c.status = 'queued';
    end if;
  exception when others then
    -- Never let the device side stop a member being archived or restored.
    raise warning 'biometric_member_archive_sync failed for member %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function app.biometric_command_text_for(text, text, text, text, integer) from public, anon, authenticated;
revoke execute on function public.biometric_device_note_dialect(text, text) from public, anon, authenticated;
grant execute on function public.biometric_device_note_dialect(text, text) to service_role;
revoke execute on function public.queue_biometric_command(text, uuid, uuid, integer) from public, anon;
grant execute on function public.queue_biometric_command(text, uuid, uuid, integer) to authenticated;
revoke execute on function public.prepare_device_for_enrollment(uuid) from public, anon;
grant execute on function public.prepare_device_for_enrollment(uuid) to authenticated;
revoke execute on function public.complete_biometric_command(text, bigint, integer, text) from public, anon, authenticated;
grant execute on function public.complete_biometric_command(text, bigint, integer, text) to service_role;
revoke execute on function app.biometric_member_archive_sync() from public, anon, authenticated;


-- ==================== 0132_door_validity_dates.sql ====================
-- ═══════════════════════════════════════════════════════════════════════
-- 0132 — Smart Access: the door enforces each member's membership dates.
--
-- REQUIRES 0131 (door-control mode in the queue) and the core member_subscriptions table.
--
-- The door device, in door-control mode, refuses a person outside their StartTime..EndTime
-- (event 29), by itself, even with the network down. Proven on the real device 2026-10-25 with
-- fingerprints: EndTime = today still opens the door (the last day is inclusive); StartTime =
-- tomorrow is refused. Dates are sent as YYYYMMDD, 0 = no limit. Strict: no grace days.
--
-- What this does
--   1. app.member_door_window(member): the one place that turns a member's membership terms into
--      the device's window. Terms that are active and not over (live or booked) form the window:
--      earliest start .. latest end, so a renewal paid in advance extends it with no gap at the
--      door. No such term (never had one, cancelled, frozen, lapsed) = an end date of yesterday,
--      which the door refuses. "Today" is the member's branch's own calendar day.
--   2. A new command kind `set_validity`: rewrites the person's row on the device with those dates.
--      Written only by the queue itself (app.queue_member_validity); clients cannot queue it.
--   3. A trigger on member_subscriptions (sell, renew, cancel, freeze, unfreeze, edit dates,
--      void): every path that changes a term, web, Android, admin or SQL, queues the new window.
--      It can never stop a sale: a fault is raised as a warning only.
--   4. Waiting updates are merged, not stacked: a second change while one is queued rewrites the
--      queued command. One that the device is already answering does not block the next
--      (the one-outstanding index no longer covers this kind while it is in flight).
--   5. A new person on a door-control device is created with their window already in the row, so
--      there is no moment when a new person can open the door unrestricted.
--   6. A set_validity that the device took but never answered is asked again (like a delete),
--      and waits 30 days rather than 24 hours: a wrong date at the door is worse than a late one.
--   7. public.queue_validity_backfill(device): the owner can queue the window for everyone
--      MyFitDesk put on a device (one time, for people created before this).
--
-- Only IDs MyFitDesk allocated itself are ever rewritten (a rewrite blanks card and password), and
-- only door-control devices that hold the person (or are about to). Attendance-mode devices cannot
-- enforce dates and get nothing.
--
-- Known limits (see SMART-ACCESS.md): the device keeps ONE window per person, so two memberships
-- with a gap between them leave the gap open; a term that only starts being paid for when a UPI
-- payment is confirmed moves the door only then; nothing re-sends the window at midnight, because
-- the device itself enforces the dates it was given.

-- ───────────────────────────────────────────────────────────────────────
-- 1. The kind, and the index that keeps one of each waiting.
-- ───────────────────────────────────────────────────────────────────────
do $$
declare
  v_name text;
begin
  for v_name in
    select conname from pg_constraint
     where conrelid = 'public.biometric_device_commands'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%upsert_user%'
  loop
    execute format('alter table public.biometric_device_commands drop constraint %I', v_name);
  end loop;
  alter table public.biometric_device_commands
    add constraint biometric_device_commands_kind_check
    check (kind in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint',
                    'delete_user', 'authorize_user', 'delete_authorization', 'set_validity'));
end;
$$;

drop index if exists public.biometric_device_commands_one_outstanding;
create unique index biometric_device_commands_one_outstanding
  on public.biometric_device_commands (integration_id, device_serial, kind, coalesce(enrollment_id, ''))
  where status in ('queued', 'sent') and kind <> 'set_validity';
-- A validity update may be queued while the previous one is with the device, but only one waits.
drop index if exists public.biometric_device_commands_one_queued_validity;
create unique index biometric_device_commands_one_queued_validity
  on public.biometric_device_commands (integration_id, device_serial, coalesce(enrollment_id, ''))
  where kind = 'set_validity' and status = 'queued';

-- ───────────────────────────────────────────────────────────────────────
-- 2. The window.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.member_door_window(p_member_id uuid)
returns table (start_date date, end_date date)
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_today date;
  v_start date;
  v_end date;
begin
  select (now() at time zone coalesce(b.timezone, 'Asia/Kolkata'))::date into v_today
    from public.members m
    left join public.branches b on b.id = m.branch_id and b.organization_id = m.organization_id
   where m.id = p_member_id;
  if v_today is null then
    v_today := (now() at time zone 'Asia/Kolkata')::date;
  end if;

  -- Active and not yet over: the current term and any booked renewal.
  select min(s.start_date), max(s.end_date) into v_start, v_end
    from public.member_subscriptions s
   where s.member_id = p_member_id and s.deleted_at is null
     and s.status = 'active' and s.end_date >= v_today;

  if v_end is null then
    -- Nothing that opens the door: yesterday, which the door refuses.
    return query select null::date, v_today - 1;
  else
    return query select v_start, v_end;
  end if;
end;
$$;

-- YYYYMMDD, or 0 for "no limit".
create or replace function app.biometric_door_date(p_date date)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case when p_date is null then '0' else to_char(p_date, 'YYYYMMDD') end;
$$;

-- The person's row on a door-control device, with their window. Same row 0131 wrote for a new
-- person, but with the dates in it.
create or replace function app.biometric_user_row_text(
  p_enrollment_id text,
  p_name text,
  p_start date,
  p_end date
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, app, pg_temp
as $$
begin
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'Invalid enrollment ID' using errcode = '22023';
  end if;
  return 'DATA UPDATE user CardNo=' || E'\tPin=' || p_enrollment_id
    || E'\tPassword=\tGroup=1\tStartTime=' || app.biometric_door_date(p_start)
    || E'\tEndTime=' || app.biometric_door_date(p_end)
    || E'\tName=' || app.biometric_safe_name(p_name)
    || E'\tPrivilege=0';
end;
$$;

-- The creating row for a member: the old language gets the old row; a door-control device gets the
-- row with the member's window in it.
create or replace function app.biometric_upsert_text(
  p_dialect text,
  p_enrollment_id text,
  p_name text,
  p_member_id uuid
)
returns text
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_window record;
begin
  if coalesce(p_dialect, 'tna') <> 'acc' then
    return app.biometric_command_text_for(p_dialect, 'upsert_user', p_enrollment_id, p_name);
  end if;
  select * into v_window from app.member_door_window(p_member_id);
  return app.biometric_user_row_text(p_enrollment_id, p_name, v_window.start_date, v_window.end_date);
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 3. Queueing a window for one member (all their door-control devices, or one).
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.queue_member_validity(p_member_id uuid, p_serial text default null)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
  v_window record;
  v_map record;
  v_dev record;
  v_text text;
  v_updated integer;
  v_done integer := 0;
begin
  select * into v_member from public.members where id = p_member_id;
  if not found or v_member.deleted_at is not null then
    return 0;
  end if;
  if not app.smart_access_active(v_member.organization_id) then
    return 0;
  end if;
  select * into v_window from app.member_door_window(p_member_id);

  -- Only IDs MyFitDesk allocated and the member still holds.
  for v_map in
    select m.integration_id, m.essl_enrollment_id as enrollment_id
      from public.member_biometric_enrollments m
      join public.biometric_enrollment_ids l
        on l.integration_id = m.integration_id and l.enrollment_id = m.essl_enrollment_id
     where m.member_id = p_member_id and l.holder = 'member' and l.member_id = p_member_id
       and l.source = 'allocated'
  loop
    v_text := app.biometric_user_row_text(
      v_map.enrollment_id, concat_ws(' ', v_member.first_name, v_member.last_name),
      v_window.start_date, v_window.end_date);

    for v_dev in
      select d.serial
        from public.biometric_devices d
       where d.integration_id = v_map.integration_id and d.status = 'active' and d.push_dialect = 'acc'
         and (p_serial is null or d.serial = upper(btrim(p_serial)))
         and (
           exists (select 1 from public.biometric_device_users u
                    where u.integration_id = d.integration_id and u.device_serial = d.serial
                      and u.enrollment_id = v_map.enrollment_id)
           or exists (select 1 from public.biometric_device_commands c
                       where c.integration_id = d.integration_id and c.device_serial = d.serial
                         and c.enrollment_id = v_map.enrollment_id and c.kind = 'upsert_user'
                         and c.status in ('queued', 'sent'))
         )
    loop
      -- A person still waiting to be created is created with the newest window.
      update public.biometric_device_commands
         set command_text = v_text
       where integration_id = v_map.integration_id and device_serial = v_dev.serial
         and enrollment_id = v_map.enrollment_id and kind = 'upsert_user' and status = 'queued';
      get diagnostics v_updated = row_count;

      -- A waiting validity update is rewritten, not stacked.
      update public.biometric_device_commands
         set command_text = v_text
       where integration_id = v_map.integration_id and device_serial = v_dev.serial
         and enrollment_id = v_map.enrollment_id and kind = 'set_validity' and status = 'queued';
      if found then
        v_done := v_done + 1;
        continue;
      end if;
      if v_updated > 0 then
        -- The creating row carries it and nothing else is needed.
        v_done := v_done + 1;
        continue;
      end if;

      begin
        insert into public.biometric_device_commands
          (organization_id, integration_id, device_serial, kind, enrollment_id, member_id,
           command_text, requested_by, expires_at)
        values (v_member.organization_id, v_map.integration_id, v_dev.serial, 'set_validity',
                v_map.enrollment_id, p_member_id, v_text, auth.uid(), now() + interval '30 days');
      exception when unique_violation then
        -- Lost a race with another queued update: rewrite that one.
        update public.biometric_device_commands
           set command_text = v_text
         where integration_id = v_map.integration_id and device_serial = v_dev.serial
           and enrollment_id = v_map.enrollment_id and kind = 'set_validity' and status = 'queued';
      end;
      v_done := v_done + 1;
    end loop;
  end loop;
  return v_done;
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 4. Every change to a term queues the new window.
-- ───────────────────────────────────────────────────────────────────────
create or replace function app.biometric_subscription_validity_sync()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member uuid := coalesce(new.member_id, old.member_id);
begin
  begin
    -- Cheap exit for the vast majority of members: no door ID, nothing to do.
    if exists (select 1 from public.member_biometric_enrollments where member_id = v_member) then
      perform app.queue_member_validity(v_member);
    end if;
  exception when others then
    -- Never let the device side stop a membership being sold, frozen or cancelled.
    raise warning 'biometric_subscription_validity_sync failed for member %: %', v_member, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists biometric_subscription_validity_sync on public.member_subscriptions;
create trigger biometric_subscription_validity_sync
  after insert or delete or update of status, start_date, end_date, deleted_at, member_id
  on public.member_subscriptions
  for each row
  execute function app.biometric_subscription_validity_sync();

-- ───────────────────────────────────────────────────────────────────────
-- 5. A new person is created with their window already in the row.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_enrollment_ids%rowtype;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    -- Reading the device's users changes nothing on it, so staff of the branch may ask.
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'sync_users', null);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- A member's ID is the number MyFitDesk gives them the first time anything is queued for them:
    -- the lowest number nobody holds. "Nobody holds" has to mean nobody on the DEVICE, so the
    -- device's whole user list must have been read first (see 0126).
    select e.essl_enrollment_id into v_enrollment
      from public.member_biometric_enrollments e
     where e.integration_id = v_dev.integration_id and e.member_id = p_member_id;
    if v_enrollment is null then
      if v_dev.users_synced_at is null
         or exists (
           select 1 from public.biometric_device_commands c
            where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
              and c.kind = 'sync_users' and c.status in ('queued', 'sent')) then
        raise exception 'MyFitDesk is reading the users on this device so it can pick a number nobody has. Try again in a minute.' using errcode = '55000';
      end if;
      v_enrollment := (public.allocate_biometric_enrollment(p_member_id, p_device_id) ->> 'enrollment_id');
    end if;
    select * into v_ledger from public.biometric_enrollment_ids
     where integration_id = v_dev.integration_id and enrollment_id = v_enrollment;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    if p_kind = 'upsert_user' then
      v_text := app.biometric_upsert_text(v_dev.push_dialect, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id);
    else
      v_text := app.biometric_command_text_for(
        v_dev.push_dialect, p_kind, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);
    end if;

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not exists (
         select 1 from public.biometric_device_users u
          where u.integration_id = v_dev.integration_id and u.device_serial = v_serial and u.enrollment_id = v_enrollment)
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_upsert_text(v_dev.push_dialect, v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_credential(v_dev.integration_id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 6. The device: a validity update it took but never answered is asked again.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_credential(v_stale.integration_id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_credential(v_stale.integration_id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_credential(v_cmd.integration_id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

-- ───────────────────────────────────────────────────────────────────────
-- 7. One-time backfill, by the owner, for people created before this.
-- ───────────────────────────────────────────────────────────────────────
create or replace function public.queue_validity_backfill(p_device_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_user record;
  v_count integer := 0;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner(v_dev.organization_id) then
    raise exception 'Only the owner can do this.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  if v_dev.push_dialect <> 'acc' then
    raise exception 'This device cannot enforce dates; it is in attendance mode.' using errcode = '22023';
  end if;

  for v_user in
    select distinct l.member_id
      from public.biometric_device_users u
      join public.biometric_enrollment_ids l
        on l.integration_id = u.integration_id and l.enrollment_id = u.enrollment_id
     where u.integration_id = v_dev.integration_id and u.device_serial = v_dev.serial
       and l.holder = 'member' and l.source = 'allocated' and l.member_id is not null
  loop
    v_count := v_count + app.queue_member_validity(v_user.member_id, v_dev.serial);
  end loop;
  return v_count;
end;
$$;

-- Both revokes (PUBLIC and the explicit anon/authenticated default grants).
revoke execute on function app.member_door_window(uuid) from public, anon, authenticated;
revoke execute on function app.biometric_door_date(date) from public, anon, authenticated;
revoke execute on function app.biometric_user_row_text(text, text, date, date) from public, anon, authenticated;
revoke execute on function app.biometric_upsert_text(text, text, text, uuid) from public, anon, authenticated;
revoke execute on function app.queue_member_validity(uuid, text) from public, anon, authenticated;
revoke execute on function app.biometric_subscription_validity_sync() from public, anon, authenticated;
revoke execute on function public.queue_biometric_command(text, uuid, uuid, integer) from public, anon;
grant execute on function public.queue_biometric_command(text, uuid, uuid, integer) to authenticated;
revoke execute on function public.claim_next_biometric_command(text) from public, anon, authenticated;
grant execute on function public.claim_next_biometric_command(text) to service_role;
revoke execute on function public.queue_validity_backfill(uuid) from public, anon;
grant execute on function public.queue_validity_backfill(uuid) to authenticated;


-- ==================== 0133_secure_essl_relay.sql ====================
-- 0133 — Authenticated relay admission, replay protection, rate limits and one-use face hand-back.
-- Requires 0121, 0122 and 0131. No biometric content or secret is stored here.
-- The app verifies an HMAC first; only then may its service-role client call these RPCs.

create table if not exists app.biometric_relay_requests (
  nonce uuid primary key,
  device_serial text not null,
  received_at timestamptz not null default clock_timestamp()
);
create index if not exists biometric_relay_requests_device_time
  on app.biometric_relay_requests (device_serial, received_at);
create index if not exists biometric_relay_requests_cleanup
  on app.biometric_relay_requests (received_at);
alter table app.biometric_relay_requests enable row level security;
alter table app.biometric_relay_requests force row level security;
revoke all on app.biometric_relay_requests from public, anon, authenticated, service_role;

alter table public.biometric_device_commands
  add column if not exists handback_authorized_at timestamptz;

create or replace function public.accept_biometric_relay_request(
  p_serial text, p_nonce uuid, p_sent_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_now timestamptz := clock_timestamp();
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_serial !~ '^[A-Z0-9_-]{1,64}$' or p_nonce is null or p_sent_at is null
     or abs(extract(epoch from (v_now - p_sent_at))) > 60 then
    return 'stale';
  end if;
  if not exists (
    select 1 from public.biometric_devices d
     where d.serial = v_serial and d.status = 'active' and app.smart_access_active(d.organization_id)
  ) then
    return 'inactive';
  end if;
  -- Serialize per device so parallel requests cannot race through the rate limit.
  perform pg_advisory_xact_lock(hashtextextended('essl-relay:' || v_serial, 0));
  if exists (select 1 from app.biometric_relay_requests where nonce = p_nonce) then
    return 'replay';
  end if;
  if (select count(*) from app.biometric_relay_requests
       where device_serial = v_serial and received_at >= v_now - interval '1 minute') >= 240 then
    return 'rate_limited';
  end if;
  insert into app.biometric_relay_requests(nonce, device_serial, received_at)
  values (p_nonce, v_serial, v_now) on conflict (nonce) do nothing;
  if not found then return 'replay'; end if;
  -- Keep nonces longer than the signed envelope's lifetime, including allowed clock skew.
  delete from app.biometric_relay_requests where received_at < v_now - interval '5 minutes';
  return 'accepted';
end;
$$;

create or replace function public.authorize_biometric_handback(p_serial text, p_pin text)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_id uuid;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  -- Capture may be posted just before or just after its command result. Both are allowed, but
  -- only for the exact linked device/PIN/member and once for that attempt. Failed/cancelled,
  -- old, archived-member and inactive-device attempts cannot authorize a template write.
  update public.biometric_device_commands c
     set handback_authorized_at = clock_timestamp()
   where c.id = (
     select q.id from public.biometric_device_commands q
       join public.biometric_devices d on d.serial = q.device_serial
         and d.integration_id = q.integration_id and d.organization_id = q.organization_id
       join public.members m on m.id = q.member_id and m.organization_id = q.organization_id
       join public.biometric_enrollment_ids l on l.integration_id = q.integration_id
         and l.enrollment_id = q.enrollment_id and l.member_id = q.member_id and l.holder = 'member'
      where d.serial = upper(btrim(coalesce(p_serial, ''))) and d.status = 'active' and d.push_dialect = 'acc'
        and app.smart_access_active(d.organization_id) and m.deleted_at is null
        and q.kind = 'enroll_face' and q.enrollment_id = p_pin
        and q.status in ('sent', 'succeeded')
        and q.sent_at >= clock_timestamp() - interval '10 minutes'
        and q.handback_authorized_at is null
      order by q.sent_at desc, q.device_cmd_id desc
      limit 1
      for update of q
   ) and c.handback_authorized_at is null
   returning c.id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.accept_biometric_relay_request(text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.accept_biometric_relay_request(text, uuid, timestamptz) to service_role;
revoke execute on function public.authorize_biometric_handback(text, text) from public, anon, authenticated;
grant execute on function public.authorize_biometric_handback(text, text) to service_role;


-- ==================== 0134_device_scoped_biometric_identity.sql ====================
-- 0134 — Device-specific PIN ownership. Requires 0133 and its prerequisites.
-- The gym ledger remains a preferred readable ID, never proof of ownership on another device.
-- Unknown device inventory stays in biometric_device_users; only confirmed person/device links
-- belong here. No template is stored. This migration queues no device writes.

do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.biometric_devices'::regclass
    and conname='biometric_devices_identity_scope_key') then
    alter table public.biometric_devices add constraint biometric_devices_identity_scope_key
      unique(id,organization_id,integration_id,serial);
  end if;
end $$;

create table if not exists public.biometric_device_enrollments (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null,
  device_serial text not null,
  organization_id uuid not null,
  integration_id uuid not null,
  enrollment_id text not null check(enrollment_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  member_id uuid,
  staff_membership_id uuid references public.staff_memberships(id) on delete restrict,
  source text not null check(source in ('allocated','manual','legacy')),
  enabled boolean not null default true,
  is_present boolean not null default false,
  confirmed_at timestamptz not null default now(),
  confirmed_by uuid references auth.users(id) on delete set null,
  face_status text not null default 'none' check(face_status in ('none','pending','awaiting_device','enrolled','failed')),
  face_enrolled_at timestamptz,
  face_retry_failed_at timestamptz,
  fingerprint_status text not null default 'none' check(fingerprint_status in ('none','pending','awaiting_device','enrolled','failed')),
  fingerprint_enrolled_at timestamptz,
  fingerprint_retry_failed_at timestamptz,
  card_status text not null default 'none' check(card_status in ('none','pending','awaiting_device','enrolled','failed')),
  card_enrolled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(num_nonnulls(member_id,staff_membership_id)=1),
  unique(device_id,enrollment_id),
  foreign key(device_id,organization_id,integration_id,device_serial)
    references public.biometric_devices(id,organization_id,integration_id,serial)
    on update cascade on delete cascade,
  foreign key(member_id,organization_id) references public.members(id,organization_id) on delete restrict
);
create unique index if not exists biometric_device_enrollments_member_key
  on public.biometric_device_enrollments(device_id,member_id) where member_id is not null;
create unique index if not exists biometric_device_enrollments_staff_key
  on public.biometric_device_enrollments(device_id,staff_membership_id) where staff_membership_id is not null;
create index if not exists biometric_device_enrollments_member_idx on public.biometric_device_enrollments(member_id);

alter table public.biometric_device_enrollments enable row level security;
alter table public.biometric_device_enrollments force row level security;
revoke all on public.biometric_device_enrollments from public,anon,authenticated;
grant select on public.biometric_device_enrollments to authenticated;
grant all on public.biometric_device_enrollments to service_role;
create or replace function app.can_read_biometric_device(p_device uuid,p_org uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select auth.uid() is not null and p_org=any(app.current_user_org_ids())
    and exists(select 1 from public.biometric_devices d where d.id=p_device and d.organization_id=p_org
      and (app.is_owner(p_org) or d.branch_id=any(app.current_user_branch_ids())));
$$;
drop policy if exists biometric_device_enrollments_read on public.biometric_device_enrollments;
create policy biometric_device_enrollments_read on public.biometric_device_enrollments for select to authenticated
  using(organization_id=any(app.current_user_org_ids()) and app.smart_access_active(organization_id)
    and (app.is_owner(organization_id)
      or (exists(select 1 from public.members m where m.id=member_id)
        and app.can_read_biometric_device(device_id,organization_id))
      or exists(select 1 from public.staff_memberships s where s.id=staff_membership_id and s.user_id=auth.uid())));

create or replace function app.biometric_device_enrollment_guard()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if tg_op='UPDATE' and (new.device_id is distinct from old.device_id
    or new.organization_id is distinct from old.organization_id or new.integration_id is distinct from old.integration_id
    or new.enrollment_id is distinct from old.enrollment_id or new.member_id is distinct from old.member_id
    or new.staff_membership_id is distinct from old.staff_membership_id) then
    raise exception 'A device identity cannot be reassigned to another person.' using errcode='42501';
  end if;
  if new.staff_membership_id is not null and not exists(select 1 from public.staff_memberships s
    where s.id=new.staff_membership_id and s.organization_id=new.organization_id) then
    raise exception 'Staff member is not in this gym.' using errcode='42501';
  end if;
  return new;
end $$;
drop trigger if exists biometric_device_enrollment_guard on public.biometric_device_enrollments;
create trigger biometric_device_enrollment_guard before insert or update on public.biometric_device_enrollments
  for each row execute function app.biometric_device_enrollment_guard();
drop trigger if exists set_updated_at on public.biometric_device_enrollments;
create trigger set_updated_at before update on public.biometric_device_enrollments
  for each row execute function app.set_updated_at();
drop trigger if exists audit_biometric_device_enrollments on public.biometric_device_enrollments;
create trigger audit_biometric_device_enrollments after insert or update of enabled on public.biometric_device_enrollments
  for each row execute function app.write_audit();

-- Carry forward only a unique device holding this PIN and a person in that same branch.
-- A multi-device PIN is deliberately not inferred from a gym-wide ledger row.
insert into public.biometric_device_enrollments
  (device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,staff_membership_id,source,is_present,
   face_status,face_enrolled_at,face_retry_failed_at,fingerprint_status,fingerprint_enrolled_at,fingerprint_retry_failed_at,
   card_status,card_enrolled_at)
select d.id,d.serial,d.organization_id,d.integration_id,u.enrollment_id,l.member_id,l.staff_membership_id,
       case when l.source='allocated' then 'allocated' else 'legacy' end,true,
       l.face_status,l.face_enrolled_at,l.face_retry_failed_at,l.fingerprint_status,l.fingerprint_enrolled_at,l.fingerprint_retry_failed_at,
       l.card_status,l.card_enrolled_at
  from public.biometric_device_users u
  join public.biometric_devices d on d.serial=u.device_serial and d.integration_id=u.integration_id and d.organization_id=u.organization_id
  join public.biometric_enrollment_ids l on l.integration_id=u.integration_id and l.enrollment_id=u.enrollment_id
 where l.holder in ('member','staff')
   and u.confirmed_at>=d.created_at
   and not exists(select 1 from public.biometric_device_commands c where c.integration_id=u.integration_id
     and c.enrollment_id=u.enrollment_id and c.device_serial<>u.device_serial
     and c.kind in ('upsert_user','enroll_face','enroll_fingerprint') and c.status in ('sent','succeeded','failed','expired'))
   and (select count(*) from public.biometric_device_users x join public.biometric_devices xd
     on xd.serial=x.device_serial and xd.integration_id=x.integration_id and xd.organization_id=x.organization_id
     where x.integration_id=u.integration_id and x.enrollment_id=u.enrollment_id)=1
   and ((l.member_id is not null and exists(select 1 from public.members m
       where m.id=l.member_id and m.organization_id=d.organization_id and m.branch_id=d.branch_id and m.deleted_at is null))
     or (l.staff_membership_id is not null and exists(select 1 from public.staff_memberships s
       where s.id=l.staff_membership_id and s.organization_id=d.organization_id and (s.branch_id is null or s.branch_id=d.branch_id))))
on conflict do nothing;

alter table public.biometric_device_commands add column if not exists device_enrollment_id uuid
  references public.biometric_device_enrollments(id) on delete set null;
update public.biometric_device_commands c set device_enrollment_id=e.id
  from public.biometric_device_enrollments e
 where c.device_enrollment_id is null and c.integration_id=e.integration_id and c.organization_id=e.organization_id
   and c.device_serial=e.device_serial and c.enrollment_id=e.enrollment_id and c.member_id=e.member_id
   and c.status in ('queued','sent')
   and c.created_at>=(select d.created_at from public.biometric_devices d where d.id=e.device_id);

update public.biometric_device_enrollments e set face_status=case when face_enrolled_at is not null then 'enrolled' else 'none' end
  where face_status in ('pending','awaiting_device') and not exists(select 1 from public.biometric_device_commands c
    where c.device_enrollment_id=e.id and c.kind='enroll_face' and c.status in ('queued','sent'));
update public.biometric_device_enrollments e set fingerprint_status=case when fingerprint_enrolled_at is not null then 'enrolled' else 'none' end
  where fingerprint_status in ('pending','awaiting_device') and not exists(select 1 from public.biometric_device_commands c
    where c.device_enrollment_id=e.id and c.kind='enroll_fingerprint' and c.status in ('queued','sent'));

alter table public.member_attendance_events
  add column if not exists biometric_device_id uuid references public.biometric_devices(id) on delete set null,
  add column if not exists recorded_branch_id uuid references public.branches(id) on delete set null;
alter table public.staff_attendance_events
  add column if not exists biometric_device_id uuid references public.biometric_devices(id) on delete set null,
  add column if not exists recorded_branch_id uuid references public.branches(id) on delete set null;

create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_identity public.biometric_device_enrollments%rowtype;
begin
  if new.kind in ('info','sync_users') then return new; end if;
  select e.* into v_identity from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id=e.device_id and d.serial=new.device_serial
   where e.organization_id=new.organization_id and e.integration_id=new.integration_id
     and e.enrollment_id=new.enrollment_id and e.member_id=new.member_id
     and (e.enabled or new.kind in ('delete_user','delete_authorization'))
     and d.status='active';
  if not found or (new.device_enrollment_id is not null and new.device_enrollment_id<>v_identity.id) then
    raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode='22023';
  end if;
  new.device_enrollment_id:=v_identity.id;
  return new;
end $$;
drop trigger if exists biometric_command_identity_guard on public.biometric_device_commands;
create trigger biometric_command_identity_guard before insert on public.biometric_device_commands
  for each row execute function app.biometric_command_identity_guard();

-- An old gym-wide unlink must not silently leave the new identity enabled for attendance/commands.
create or replace function app.biometric_unlink_device_identities()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  update public.biometric_device_enrollments set enabled=false
   where integration_id=old.integration_id and member_id=old.member_id;
  update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member was unlinked.'
   where integration_id=old.integration_id and member_id=old.member_id and status='queued'
     and kind not in ('delete_user','delete_authorization');
  return null;
end $$;
drop trigger if exists biometric_unlink_device_identities on public.member_biometric_enrollments;
create trigger biometric_unlink_device_identities after delete on public.member_biometric_enrollments
  for each row execute function app.biometric_unlink_device_identities();

create or replace function app.biometric_unlink_staff_device_identities()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  update public.biometric_device_enrollments set enabled=false
    where integration_id=old.integration_id and staff_membership_id=old.staff_membership_id;
  return null;
end $$;
drop trigger if exists biometric_unlink_staff_device_identities on public.staff_biometric_enrollments;
create trigger biometric_unlink_staff_device_identities after delete on public.staff_biometric_enrollments
  for each row execute function app.biometric_unlink_staff_device_identities();

create or replace function public.link_staff_device_enrollment(p_membership_id uuid,p_device_id uuid,p_enrollment_id text)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_dev public.biometric_devices%rowtype; v_staff public.staff_memberships%rowtype;
  v_existing public.biometric_device_enrollments%rowtype; v_id uuid; v_number bigint;
begin
  select * into v_dev from public.biometric_devices where id=p_device_id;
  select * into v_staff from public.staff_memberships where id=p_membership_id;
  if v_dev.id is null or v_staff.id is null or v_staff.organization_id<>v_dev.organization_id or auth.uid() is null
    or not(v_dev.organization_id=any(app.current_user_org_ids())) or not app.is_owner(v_dev.organization_id)
    or v_dev.status<>'active' or not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Only the gym owner can link this team member to this device.' using errcode='42501';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    or not exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
      and u.organization_id=v_dev.organization_id and u.device_serial=v_dev.serial and u.enrollment_id=p_enrollment_id) then
    raise exception 'That ID has not been read from this device.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
  select * into v_existing from public.biometric_device_enrollments where device_id=v_dev.id and enrollment_id=p_enrollment_id for update;
  if found then
    if v_existing.staff_membership_id is distinct from p_membership_id then
      raise exception 'That ID belongs to someone else on this device.' using errcode='23505';
    end if;
    update public.biometric_device_enrollments set enabled=true,is_present=true,confirmed_at=now(),confirmed_by=auth.uid()
      where id=v_existing.id returning id into v_id;
  else
    insert into public.biometric_device_enrollments(device_id,device_serial,organization_id,integration_id,enrollment_id,staff_membership_id,source,is_present,confirmed_by)
      values(v_dev.id,v_dev.serial,v_dev.organization_id,v_dev.integration_id,p_enrollment_id,p_membership_id,'manual',true,auth.uid()) returning id into v_id;
  end if;
  if not exists(select 1 from public.staff_biometric_enrollments where integration_id=v_dev.integration_id and staff_membership_id=p_membership_id) then
    perform 1 from public.biometric_integrations where id=v_dev.integration_id for update;
    with taken as(select enrollment_number n from public.biometric_enrollment_ids where integration_id=v_dev.integration_id and enrollment_number is not null),
      candidates as(select 1::bigint n union select n+1 from taken)
      select min(n) into v_number from candidates c where n between 1 and 999999999 and not exists(select 1 from taken t where t.n=c.n);
    if v_number is null then raise exception 'No enrollment references are left.' using errcode='53400'; end if;
    insert into public.staff_biometric_enrollments(organization_id,staff_membership_id,integration_id,essl_enrollment_id)
      values(v_dev.organization_id,p_membership_id,v_dev.integration_id,v_number::text);
  end if;
  return v_id;
end $$;

create or replace function public.link_member_device_enrollment(p_member_id uuid,p_device_id uuid,p_enrollment_id text)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_member public.members%rowtype; v_dev public.biometric_devices%rowtype; v_id uuid; v_existing public.biometric_device_enrollments%rowtype;
begin
  select * into v_member from public.members where id=p_member_id and deleted_at is null;
  select * into v_dev from public.biometric_devices where id=p_device_id;
  if v_member.id is null or v_dev.id is null or v_member.organization_id<>v_dev.organization_id or v_dev.status<>'active'
    or auth.uid() is null or not(v_dev.organization_id=any(app.current_user_org_ids()))
    or not app.is_owner_or_staff(v_dev.organization_id) or not app.smart_access_active(v_dev.organization_id)
    or not(v_member.branch_id=any(app.current_user_branch_ids()))
    or (not app.is_owner(v_dev.organization_id) and not(v_dev.branch_id=any(app.current_user_branch_ids()))) then
    raise exception 'You cannot link this member to this device.' using errcode='42501';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    or not exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
      and u.organization_id=v_dev.organization_id and u.device_serial=v_dev.serial and u.enrollment_id=p_enrollment_id) then
    raise exception 'That ID has not been read from this device.' using errcode='22023';
  end if;
  -- Same per-device lock as reservation: concurrent link/create cannot claim the same PIN.
  perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
  select * into v_existing from public.biometric_device_enrollments where device_id=v_dev.id and enrollment_id=p_enrollment_id for update;
  if found then
    if v_existing.member_id is distinct from p_member_id then
      raise exception 'That ID belongs to someone else on this device.' using errcode='23505';
    end if;
    update public.biometric_device_enrollments set enabled=true,is_present=true,confirmed_at=now(),confirmed_by=auth.uid()
      where id=v_existing.id returning id into v_id;
  else
    insert into public.biometric_device_enrollments(device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,source,is_present,confirmed_by)
      values(v_dev.id,v_dev.serial,v_dev.organization_id,v_dev.integration_id,p_enrollment_id,p_member_id,'manual',true,auth.uid()) returning id into v_id;
  end if;
  -- Keep a preferred readable gym ID for legacy forms; it is not the PIN on this device.
  if not exists(select 1 from public.member_biometric_enrollments where member_id=p_member_id and integration_id=v_dev.integration_id) then
    perform public.allocate_biometric_enrollment(p_member_id,p_device_id);
  end if;
  return v_id;
end $$;

create or replace function public.list_unassigned_device_enrollments(p_member_id uuid default null,p_org uuid default null)
returns table(device_id uuid,device_label text,device_serial text,enrollment_id text,first_seen_at timestamptz)
language plpgsql stable security definer set search_path=public,app,pg_temp as $$
begin
  if auth.uid() is null or (p_member_id is null and p_org is null) then return; end if;
  return query select d.id,coalesce(d.label,'Device '||right(d.serial,4)),d.serial,u.enrollment_id,u.confirmed_at
    from public.biometric_device_users u
    join public.biometric_devices d on d.serial=u.device_serial and d.integration_id=u.integration_id and d.organization_id=u.organization_id
   where d.status='active' and d.organization_id=any(app.current_user_org_ids()) and app.smart_access_active(d.organization_id)
     and (p_org is null or d.organization_id=p_org)
     and app.is_owner_or_staff(d.organization_id)
     and (app.is_owner(d.organization_id) or d.branch_id=any(app.current_user_branch_ids()))
     and (p_member_id is null or exists(select 1 from public.members m where m.id=p_member_id
       and m.organization_id=d.organization_id and m.deleted_at is null and m.branch_id=any(app.current_user_branch_ids())))
     and (not exists(select 1 from public.biometric_device_enrollments e where e.device_id=d.id and e.enrollment_id=u.enrollment_id)
       or (p_member_id is not null and exists(select 1 from public.biometric_device_enrollments e
         where e.device_id=d.id and e.enrollment_id=u.enrollment_id and e.member_id=p_member_id and not e.enabled)))
   order by u.confirmed_at desc,d.id,u.enrollment_id limit 200;
end $$;

-- Device-specific queue, results and attendance. Historical migrations are unchanged.

create or replace function app.biometric_set_device_credential(
  p_device uuid,
  p_enrollment_id text,
  p_credential text,
  p_status text,
  p_stamp boolean default false
)
returns void
language sql
set search_path = public, app, pg_temp
as $$
  update public.biometric_device_enrollments
     set face_status = case when p_credential = 'face'
           then case when p_status = 'failed' and face_enrolled_at is not null then 'enrolled' else p_status end
           else face_status end,
         face_enrolled_at = case when p_credential = 'face' and p_stamp then now() else face_enrolled_at end,
         face_retry_failed_at = case when p_credential = 'face'
           then case when p_status = 'failed' and face_enrolled_at is not null then now()
                     when p_status = 'pending' or p_stamp then null
                     else face_retry_failed_at end
           else face_retry_failed_at end,
         fingerprint_status = case when p_credential = 'fingerprint'
           then case when p_status = 'failed' and fingerprint_enrolled_at is not null then 'enrolled' else p_status end
           else fingerprint_status end,
         fingerprint_enrolled_at = case when p_credential = 'fingerprint' and p_stamp then now() else fingerprint_enrolled_at end,
         fingerprint_retry_failed_at = case when p_credential = 'fingerprint'
           then case when p_status = 'failed' and fingerprint_enrolled_at is not null then now()
                     when p_status = 'pending' or p_stamp then null
                     else fingerprint_retry_failed_at end
           else fingerprint_retry_failed_at end
   where device_id = p_device and enrollment_id = p_enrollment_id;
$$;

create or replace function app.biometric_revert_device_credential(p_device uuid, p_enrollment_id text, p_credential text)
returns void
language sql
set search_path = public, app, pg_temp
as $$
  update public.biometric_device_enrollments
     set face_status = case when p_credential = 'face'
           then case when face_enrolled_at is not null then 'enrolled' else 'none' end else face_status end,
         fingerprint_status = case when p_credential = 'fingerprint'
           then case when fingerprint_enrolled_at is not null then 'enrolled' else 'none' end else fingerprint_status end
   where device_id = p_device and enrollment_id = p_enrollment_id;
$$;

create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_device_enrollments%rowtype;
  v_preferred_source text;
  v_number bigint;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    -- Reading the device's users changes nothing on it, so staff of the branch may ask.
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'sync_users', null);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- Ownership is local to this device; a preferred gym ID is only a starting number.
    perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
    select * into v_ledger from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
    if found then
      if not v_ledger.enabled then
        raise exception 'Link this member to this device again before enrolling.' using errcode='22023';
      end if;
      v_enrollment:=v_ledger.enrollment_id;
    else
      -- A known gym ID never bypasses reading a different device first.
      if v_dev.users_synced_at is null or v_dev.users_synced_at<now()-interval '12 hours'
        or exists(select 1 from public.biometric_device_commands c where c.integration_id=v_dev.integration_id
          and c.device_serial=v_serial and c.kind='sync_users' and c.status in ('queued','sent')) then
        raise exception 'MyFitDesk is reading the users on this device. Try again in a minute.' using errcode='55000';
      end if;
      select e.essl_enrollment_id,l.source into v_enrollment,v_preferred_source
        from public.member_biometric_enrollments e join public.biometric_enrollment_ids l
          on l.integration_id=e.integration_id and l.enrollment_id=e.essl_enrollment_id
        where e.integration_id=v_dev.integration_id and e.member_id=p_member_id;
      if v_enrollment is null then
        v_enrollment:=(public.allocate_biometric_enrollment(p_member_id,p_device_id)->>'enrollment_id');
        v_preferred_source:='allocated';
      end if;
      if v_preferred_source<>'allocated' then
        raise exception 'Link the member to their ID on this device before enrolling.' using errcode='22023';
      end if;
      if exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
          and u.device_serial=v_serial and u.enrollment_id=v_enrollment)
        or exists(select 1 from public.biometric_device_enrollments e where e.device_id=v_dev.id and e.enrollment_id=v_enrollment) then
        -- The preferred number belongs to somebody on this device. Reserve a different free PIN.
        with taken as (
          select u.enrollment_id as pin from public.biometric_device_users u
            where u.integration_id=v_dev.integration_id and u.device_serial=v_serial
          union select e.enrollment_id from public.biometric_device_enrollments e where e.device_id=v_dev.id
        ), candidates as (
          select 1::bigint n union select pin::bigint+1 from taken where pin ~ '^[0-9]{1,9}$'
        ) select min(n) into v_number from candidates where n between 1 and 999999999
            and not exists(select 1 from taken where pin=n::text);
        if v_number is null then raise exception 'No free device IDs are left.' using errcode='53400'; end if;
        v_enrollment:=v_number::text;
      end if;
      insert into public.biometric_device_enrollments
        (device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,source,confirmed_by)
        values(v_dev.id,v_serial,v_dev.organization_id,v_dev.integration_id,v_enrollment,p_member_id,'allocated',auth.uid())
        returning * into v_ledger;
    end if;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    if p_kind = 'upsert_user' then
      v_text := app.biometric_upsert_text(v_dev.push_dialect, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id);
    else
      v_text := app.biometric_command_text_for(
        v_dev.push_dialect, p_kind, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);
    end if;

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not v_ledger.is_present
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_upsert_text(v_dev.push_dialect, v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e join public.members m on m.id=e.member_id
          and m.organization_id=e.organization_id
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id
          and (e.enabled or c.kind in ('delete_user','delete_authorization'))
          and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')));

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

create or replace function public.complete_biometric_command(
  p_serial text,
  p_device_cmd_id bigint,
  p_return_code integer,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean;
  v_credential text;
  v_detail text := p_detail;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  -- A read answers with how many rows it found (0 or more); everything else answers 0 for success.
  v_ok := case when v_cmd.kind in ('sync_users', 'query_user') then p_return_code >= 0 else p_return_code = 0 end;

  -- A face enrolment the device refused because it had only just reconnected is simply asked again,
  -- a few seconds later (the device checks in every few seconds), up to 4 tries in all.
  if v_cmd.kind = 'enroll_face' and p_return_code = -12 and v_cmd.attempts < 4 then
    update public.biometric_device_commands
       set status = 'queued', sent_at = null, result_code = p_return_code,
           result_detail = 'The device was busy; trying again.'
     where id = v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, 'face', 'pending');
    return jsonb_build_object('found', true, 'status', 'queued', 'changed', true);
  end if;

  if v_cmd.kind = 'enroll_face' and not v_ok then
    v_detail := coalesce(
      case p_return_code
        when 5 then 'This face is already on the device under another ID.'
        when 6 then 'Nobody presented a face in time. Ask the member to look at the device and try again.'
        when -12 then 'The device was busy. Try again in a moment.'
      end,
      p_detail);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(v_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    update public.biometric_device_enrollments set is_present=true
      where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  -- The device no longer holds this ID. Once no device does, the biometrics are gone too. The ID
  -- itself stays with the member.
  if v_ok and v_cmd.kind = 'delete_user' then
    delete from public.biometric_device_users
     where integration_id = v_cmd.integration_id and device_serial = v_serial and enrollment_id = v_cmd.enrollment_id;
    update public.biometric_device_enrollments
       set is_present=false,face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
           fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,
           card_status='none',card_enrolled_at=null
     where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
  end if;

  -- The users arrive in uploads BEFORE the device reports the command done, so by now the
  -- ledger holds them: the device's list has been read.
  if v_ok and v_cmd.kind = 'sync_users' then
    update public.biometric_devices set users_synced_at = now() where serial = v_serial;
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

create or replace function public.cancel_biometric_command(p_command_id uuid)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_cmd public.biometric_device_commands%rowtype;
begin
  select * into v_cmd from public.biometric_device_commands where id = p_command_id for update;
  if not found
     or auth.uid() is null
     or not (v_cmd.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_cmd.organization_id)
     or (not app.is_owner(v_cmd.organization_id) and not exists(select 1 from public.biometric_devices d
       where d.serial=v_cmd.device_serial and d.organization_id=v_cmd.organization_id
         and d.branch_id=any(app.current_user_branch_ids()))) then
    raise exception 'Command not found.' using errcode = '42501';
  end if;
  if v_cmd.status <> 'queued' then
    raise exception 'Only a command the device has not picked up yet can be cancelled.' using errcode = '22023';
  end if;
  update public.biometric_device_commands set status = 'cancelled', completed_at = now() where id = v_cmd.id;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_revert_device_credential((select device_id from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id), v_cmd.enrollment_id, app.biometric_credential_of(v_cmd.kind));
  end if;
end;
$$;

create or replace function public.authorize_biometric_handback(p_serial text, p_pin text)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_id uuid;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  -- Capture may be posted just before or just after its command result. Both are allowed, but
  -- only for the exact linked device/PIN/member and once for that attempt. Failed/cancelled,
  -- old, archived-member and inactive-device attempts cannot authorize a template write.
  update public.biometric_device_commands c
     set handback_authorized_at = clock_timestamp()
   where c.id = (
     select q.id from public.biometric_device_commands q
       join public.biometric_devices d on d.serial = q.device_serial
         and d.integration_id = q.integration_id and d.organization_id = q.organization_id
       join public.members m on m.id = q.member_id and m.organization_id = q.organization_id
       join public.biometric_device_enrollments l on l.id=q.device_enrollment_id and l.device_id=d.id
         and l.integration_id=q.integration_id and l.enrollment_id=q.enrollment_id and l.member_id=q.member_id and l.enabled
      where d.serial = upper(btrim(coalesce(p_serial, ''))) and d.status = 'active' and d.push_dialect = 'acc'
        and app.smart_access_active(d.organization_id) and m.deleted_at is null
        and q.kind = 'enroll_face' and q.enrollment_id = p_pin
        and q.status in ('sent', 'succeeded')
        and q.sent_at >= clock_timestamp() - interval '10 minutes'
        and q.handback_authorized_at is null
      order by q.sent_at desc, q.device_cmd_id desc
      limit 1
      for update of q
   ) and c.handback_authorized_at is null
   returning c.id into v_id;
  return v_id;
end;
$$;

create or replace function public.ingest_biometric_attendance(
  p_integration_id uuid,
  p_events jsonb,
  p_covered_until timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_int public.biometric_integrations%rowtype;
  v_job uuid;
  v_event jsonb;
  v_total integer := 0;
  v_accepted integer := 0;
  v_duplicates integer := 0;
  v_failed integer := 0;
  v_enrollment text;
  v_ts_text text;
  v_ts timestamptz;
  v_type text;
  v_member uuid;
  v_staff uuid;
  v_reason text;
  v_device public.biometric_devices%rowtype;
  v_device_serial text;
  v_rows integer;
  v_status text;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'events must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 1000 then
    raise exception 'At most 1000 events per request' using errcode = '22023';
  end if;

  select * into v_int from public.biometric_integrations where id = p_integration_id for update;
  if not found then
    raise exception 'Unknown integration' using errcode = 'P0002';
  end if;
  if not v_int.is_enabled
     or v_int.configuration_status not in ('connected', 'verified')
     or not app.smart_access_entitled(v_int.organization_id) then
    raise exception 'Integration is not accepting events' using errcode = 'P0001';
  end if;

  insert into public.biometric_sync_jobs (organization_id, integration_id, sync_type, status, started_at)
  values (v_int.organization_id, v_int.id, 'attendance_push', 'running', now())
  returning id into v_job;

  for v_event in select value from jsonb_array_elements(p_events) loop
    v_total := v_total + 1;
    v_reason := null;
    v_member := null;
    v_staff := null;
    v_enrollment := btrim(coalesce(v_event ->> 'enrollment_id', ''));
    v_ts_text := btrim(coalesce(v_event ->> 'timestamp', ''));
    v_type := coalesce(nullif(v_event ->> 'type', ''), 'unknown');

    if v_enrollment = '' then
      v_reason := 'missing_enrollment_id';
    elsif v_ts_text !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
      v_reason := 'timestamp_needs_utc_offset';
    elsif v_type not in ('check_in', 'check_out', 'unknown') then
      v_reason := 'unknown_event_type';
    else
      begin
        v_ts := v_ts_text::timestamptz;
      exception when others then
        v_reason := 'invalid_timestamp';
      end;
      if v_reason is null and v_ts > now() + interval '10 minutes' then
        v_reason := 'future_timestamp';
      end if;
    end if;

    if v_reason is null then
      v_device_serial:=upper(btrim(coalesce(v_event->>'device_id','')));
      select * into v_device from public.biometric_devices where serial=v_device_serial
        and integration_id=v_int.id and organization_id=v_int.organization_id;
      if v_device.id is not null then
        select e.member_id,e.staff_membership_id into v_member,v_staff
          from public.biometric_device_enrollments e
         where e.device_id=v_device.id and e.integration_id=v_int.id and e.enrollment_id=v_enrollment
           and e.enabled and e.is_present;
      end if;
      if v_member is null and v_staff is null then
        v_reason := 'unknown_enrollment';
      end if;
    end if;

    if v_reason is not null then
      v_failed := v_failed + 1;
      insert into public.biometric_sync_job_items (organization_id, job_id, essl_enrollment_id, command, status, error)
      values (v_int.organization_id, v_job, nullif(left(v_enrollment, 32), ''), 'ingest_event', 'failed', v_reason);
      continue;
    end if;

    if v_member is not null then
      insert into public.member_attendance_events
        (organization_id, member_id, integration_id, essl_enrollment_id, device_id, biometric_device_id, recorded_branch_id, event_type, event_timestamp, external_event_id)
      values
        (v_int.organization_id, v_member, v_int.id, v_enrollment,
         v_device.serial,v_device.id,v_device.branch_id,
         v_type, v_ts,
         nullif(left(btrim(coalesce(v_event ->> 'external_id', '')), 128), ''))
      on conflict do nothing;
    else
      insert into public.staff_attendance_events
        (organization_id, staff_membership_id, integration_id, essl_enrollment_id, device_id, biometric_device_id, recorded_branch_id, event_type, event_timestamp, external_event_id)
      values
        (v_int.organization_id, v_staff, v_int.id, v_enrollment,
         v_device.serial,v_device.id,v_device.branch_id,
         v_type, v_ts,
         nullif(left(btrim(coalesce(v_event ->> 'external_id', '')), 128), ''))
      on conflict do nothing;
    end if;
    get diagnostics v_rows = row_count;
    if v_rows = 1 then
      v_accepted := v_accepted + 1;
    else
      v_duplicates := v_duplicates + 1;
    end if;
  end loop;

  v_status := case
    when v_failed = 0 then 'completed'
    when v_failed = v_total then 'failed'
    else 'partially_failed'
  end;

  update public.biometric_sync_jobs
     set status = v_status,
         total_records = v_total,
         successful_records = v_accepted + v_duplicates,
         failed_records = v_failed,
         completed_at = now(),
         error_summary = case when v_failed > 0 then v_failed || ' event(s) could not be matched or were invalid.' end
   where id = v_job;

  update public.biometric_integrations
     set last_event_received_at = case when v_total > 0 then now() else last_event_received_at end,
         last_successful_sync_at = case
           when p_covered_until is null then last_successful_sync_at
           else greatest(coalesce(last_successful_sync_at, '-infinity'::timestamptz), least(p_covered_until, now()))
         end,
         last_sync_error = null
   where id = v_int.id;

  return jsonb_build_object('job_id', v_job, 'status', v_status, 'total', v_total,
    'accepted', v_accepted, 'duplicates', v_duplicates, 'failed', v_failed);
end;
$$;

create or replace function public.queue_validity_backfill(p_device_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_user record;
  v_count integer := 0;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner(v_dev.organization_id) then
    raise exception 'Only the owner can do this.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  if v_dev.push_dialect <> 'acc' then
    raise exception 'This device cannot enforce dates; it is in attendance mode.' using errcode = '22023';
  end if;

  for v_user in
    select distinct e.member_id from public.biometric_device_enrollments e
      where e.device_id=v_dev.id and e.enabled and e.is_present and e.source='allocated' and e.member_id is not null
  loop
    v_count := v_count + app.queue_member_validity(v_user.member_id, v_dev.serial);
  end loop;
  return v_count;
end;
$$;

-- Only this member's confirmed identity on each specific device can receive an access update.
create or replace function app.queue_member_validity(p_member_id uuid,p_serial text default null)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_member public.members%rowtype; v_window record; v_identity record; v_text text; v_done integer:=0; v_updated integer;
begin
  select * into v_member from public.members where id=p_member_id;
  if not found or v_member.deleted_at is not null or not app.smart_access_active(v_member.organization_id) then return 0; end if;
  select * into v_window from app.member_door_window(p_member_id);
  for v_identity in
    select e.* from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
     where e.member_id=p_member_id and e.organization_id=v_member.organization_id and e.enabled and e.source='allocated'
       and d.status='active' and d.push_dialect='acc' and (p_serial is null or d.serial=upper(btrim(p_serial)))
       and (e.is_present or exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=e.id
         and c.kind='upsert_user' and c.status in ('queued','sent')))
  loop
    v_text:=app.biometric_user_row_text(v_identity.enrollment_id,concat_ws(' ',v_member.first_name,v_member.last_name),v_window.start_date,v_window.end_date);
    update public.biometric_device_commands set command_text=v_text where device_enrollment_id=v_identity.id and kind='upsert_user' and status='queued';
    get diagnostics v_updated=row_count;
    update public.biometric_device_commands set command_text=v_text where device_enrollment_id=v_identity.id and kind='set_validity' and status='queued';
    if found or v_updated>0 then v_done:=v_done+1; continue; end if;
    begin
      insert into public.biometric_device_commands
        (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
        values(v_identity.organization_id,v_identity.integration_id,v_identity.device_serial,v_identity.id,'set_validity',
          v_identity.enrollment_id,p_member_id,v_text,auth.uid(),now()+interval '30 days');
    exception when unique_violation then
      update public.biometric_device_commands set command_text=v_text
        where device_enrollment_id=v_identity.id and kind='set_validity' and status='queued';
    end;
    v_done:=v_done+1;
  end loop;
  return v_done;
end $$;

create or replace function app.biometric_member_archive_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_identity record; v_cancel record;
begin
  begin
    if old.deleted_at is null and new.deleted_at is not null then
      for v_cancel in update public.biometric_device_commands c
          set status='cancelled',completed_at=now(),result_detail='The member was archived.'
          where c.member_id=new.id and c.organization_id=new.organization_id and c.status='queued'
            and c.kind not in ('delete_user','delete_authorization')
          returning c.device_enrollment_id,c.enrollment_id,c.kind
      loop
        if app.biometric_credential_of(v_cancel.kind) is not null then
          perform app.biometric_revert_device_credential(
            (select device_id from public.biometric_device_enrollments where id=v_cancel.device_enrollment_id),
            v_cancel.enrollment_id,app.biometric_credential_of(v_cancel.kind));
        end if;
      end loop;
      if not app.smart_access_active(new.organization_id) then return null; end if;
      for v_identity in
        select e.*,d.push_dialect from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
         where e.member_id=new.id and e.organization_id=new.organization_id and d.status='active'
           and (e.is_present or exists(select 1 from public.biometric_device_commands c
             where c.device_enrollment_id=e.id and c.kind='upsert_user' and c.status='sent'))
      loop
        begin
          insert into public.biometric_device_commands
            (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
          values(new.organization_id,v_identity.integration_id,v_identity.device_serial,v_identity.id,'delete_user',
            v_identity.enrollment_id,new.id,app.biometric_command_text_for(v_identity.push_dialect,'delete_user',v_identity.enrollment_id),
            auth.uid(),now()+interval '30 days');
        exception when unique_violation then null; end;
        if v_identity.push_dialect='acc' then
          begin
            insert into public.biometric_device_commands
              (organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
            values(new.organization_id,v_identity.integration_id,v_identity.device_serial,v_identity.id,'delete_authorization',
              v_identity.enrollment_id,new.id,app.biometric_command_text_for('acc','delete_authorization',v_identity.enrollment_id),
              auth.uid(),now()+interval '30 days');
          exception when unique_violation then null; end;
        end if;
      end loop;
    elsif old.deleted_at is not null and new.deleted_at is null then
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member was restored.'
        where member_id=new.id and organization_id=new.organization_id and kind in ('delete_user','delete_authorization') and status='queued';
    end if;
  exception when others then
    raise warning 'biometric_member_archive_sync could not queue the device cleanup: %',sqlerrm;
  end;
  return null;
end $$;

-- Unlink/relink must never revive queued commands or cached PIN ownership from the previous registration.
create or replace function app.biometric_device_identity_lifecycle()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if tg_op='DELETE' or (tg_op='UPDATE' and new.serial is distinct from old.serial) then
    update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The device registration changed.'
      where organization_id=old.organization_id and integration_id=old.integration_id and device_serial=old.serial and status in ('queued','sent');
    delete from public.biometric_device_users where organization_id=old.organization_id and integration_id=old.integration_id and device_serial=old.serial;
    if tg_op='UPDATE' then
      update public.biometric_device_enrollments set enabled=false,is_present=false,
        face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
        fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,card_status='none',card_enrolled_at=null
        where device_id=old.id;
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists biometric_device_identity_lifecycle on public.biometric_devices;
create trigger biometric_device_identity_lifecycle before delete or update of serial on public.biometric_devices
  for each row execute function app.biometric_device_identity_lifecycle();

-- Old queued person commands with no safe binding must not survive the migration.
update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='Device ownership needs confirmation.'
  where status='queued' and kind not in ('info','sync_users') and device_enrollment_id is null;

revoke execute on function app.can_read_biometric_device(uuid,uuid) from public,anon;
grant execute on function app.can_read_biometric_device(uuid,uuid) to authenticated;
revoke execute on function app.biometric_device_enrollment_guard() from public,anon,authenticated;
revoke execute on function app.biometric_command_identity_guard() from public,anon,authenticated;
revoke execute on function app.biometric_unlink_device_identities() from public,anon,authenticated;
revoke execute on function app.biometric_unlink_staff_device_identities() from public,anon,authenticated;
revoke execute on function app.biometric_device_identity_lifecycle() from public,anon,authenticated;
revoke execute on function app.biometric_set_device_credential(uuid,text,text,text,boolean) from public,anon,authenticated;
revoke execute on function app.biometric_revert_device_credential(uuid,text,text) from public,anon,authenticated;
revoke execute on function public.link_member_device_enrollment(uuid,uuid,text) from public,anon;
grant execute on function public.link_member_device_enrollment(uuid,uuid,text) to authenticated;
revoke execute on function public.link_staff_device_enrollment(uuid,uuid,text) from public,anon;
grant execute on function public.link_staff_device_enrollment(uuid,uuid,text) to authenticated;
revoke execute on function public.list_unassigned_device_enrollments(uuid,uuid) from public,anon;
grant execute on function public.list_unassigned_device_enrollments(uuid,uuid) to authenticated;
-- Replaced functions retain their closed ACLs; restate the service-only public endpoints.
revoke execute on function public.claim_next_biometric_command(text) from public,anon,authenticated;
grant execute on function public.claim_next_biometric_command(text) to service_role;
revoke execute on function public.complete_biometric_command(text,bigint,integer,text) from public,anon,authenticated;
grant execute on function public.complete_biometric_command(text,bigint,integer,text) to service_role;
revoke execute on function public.authorize_biometric_handback(text,text) from public,anon,authenticated;
grant execute on function public.authorize_biometric_handback(text,text) to service_role;
revoke execute on function public.ingest_biometric_attendance(uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.ingest_biometric_attendance(uuid,jsonb,timestamptz) to service_role;


-- ==================== 0135_verified_biometric_inventory.sql ====================
-- 0135 — A complete, counted, atomically persisted device inventory before writes.
-- Requires 0134. No device commands are queued by applying this migration.
alter table public.biometric_devices
  add column if not exists reported_user_count integer check(reported_user_count between 0 and 100000),
  add column if not exists reported_user_count_at timestamptz;

create table if not exists app.biometric_inventory_reads (
  device_id uuid primary key references public.biometric_devices(id) on delete cascade,
  command_id uuid not null unique references public.biometric_device_commands(id) on delete cascade,
  started_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  status text not null default 'collecting' check(status in ('collecting','complete','failed','stale')),
  expected_count integer check(expected_count between 0 and 100000),
  received_count integer not null default 0,
  error_code text,
  invalidated_by uuid references public.biometric_device_commands(id) on delete set null
);
create table if not exists app.biometric_inventory_read_ids (
  command_id uuid not null references app.biometric_inventory_reads(command_id) on delete cascade,
  enrollment_id text not null check(enrollment_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  primary key(command_id,enrollment_id)
);
alter table app.biometric_inventory_reads enable row level security;
alter table app.biometric_inventory_reads force row level security;
alter table app.biometric_inventory_read_ids enable row level security;
alter table app.biometric_inventory_read_ids force row level security;
revoke all on app.biometric_inventory_reads,app.biometric_inventory_read_ids from public,anon,authenticated,service_role;
alter table public.biometric_device_commands
  add column if not exists inventory_verified_at timestamptz,
  add column if not exists inventory_read_command_id uuid references public.biometric_device_commands(id) on delete set null;

create or replace function app.biometric_inventory_ready(p_device uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists(select 1 from public.biometric_devices d join app.biometric_inventory_reads r on r.device_id=d.id
    where d.id=p_device and d.status='active' and r.status='complete'
      and d.users_synced_at is not null and d.users_synced_at>=now()-interval '5 minutes'
      and r.completed_at=d.users_synced_at and r.received_count=r.expected_count
      and not exists(select 1 from public.biometric_device_commands c where c.device_serial=d.serial
        and c.integration_id=d.integration_id and c.kind='sync_users' and c.status in ('queued','sent')));
$$;

create or replace function app.invalidate_biometric_inventory(p_device uuid,p_command uuid default null)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  perform 1 from public.biometric_devices where id=p_device for key share;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||p_device::text,0));
  update public.biometric_devices set users_synced_at=null,reported_user_count_at=null where id=p_device;
  update app.biometric_inventory_reads set status=case when status='collecting' then 'failed' else 'stale' end,
    error_code=case when p_command is null then 'device_users_changed' else 'owned_user_write' end,
    invalidated_by=p_command where device_id=p_device;
end $$;

-- A just-created user may not survive a reconnect until a credential is captured. Continue
-- only that exact pre-verified create/authorize/enroll chain, not another queued user's write.
create or replace function app.biometric_write_inventory_allowed(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists(select 1 from public.biometric_device_commands c join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
    where c.id=p_command and ((app.biometric_inventory_ready(e.device_id) and exists(
      select 1 from app.biometric_inventory_reads current_read where current_read.device_id=e.device_id
        and ((e.is_present and exists(select 1 from app.biometric_inventory_read_ids i
          where i.command_id=current_read.command_id and i.enrollment_id=e.enrollment_id))
          or (not e.is_present and c.kind in ('upsert_user','delete_user','delete_authorization')
            and not exists(select 1 from app.biometric_inventory_read_ids i
              where i.command_id=current_read.command_id and i.enrollment_id=e.enrollment_id))))) or exists(
      select 1 from app.biometric_inventory_reads r join public.biometric_device_commands previous on previous.id=r.invalidated_by
      where r.device_id=e.device_id and r.status='stale' and r.error_code='owned_user_write'
        and r.command_id=c.inventory_read_command_id and r.completed_at=c.inventory_verified_at
        and previous.device_enrollment_id=c.device_enrollment_id and previous.status='succeeded'
        and previous.completed_at>=now()-interval '2 minutes' and c.created_at<=previous.sent_at
        and ((previous.kind='upsert_user' and c.kind in ('authorize_user','enroll_face','enroll_fingerprint'))
          or (previous.kind='delete_user' and c.kind='delete_authorization')))));
$$;

create or replace function public.invalidate_biometric_device_inventory(p_serial text)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_device uuid;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  select id into v_device from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,'')));
  if v_device is not null then perform app.invalidate_biometric_inventory(v_device); end if;
end $$;

create or replace function public.biometric_note_user_count(p_serial text,p_count integer)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_dev public.biometric_devices%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_count is null or p_count<0 or p_count>100000 then raise exception 'Invalid user count' using errcode='22023'; end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,''))) for key share;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  if exists(select 1 from app.biometric_inventory_reads where device_id=v_dev.id and expected_count is not null
      and expected_count<>p_count and status in ('collecting','complete')) then
    perform app.invalidate_biometric_inventory(v_dev.id);
  end if;
  update public.biometric_devices set reported_user_count=p_count,reported_user_count_at=clock_timestamp() where id=v_dev.id;
end $$;

create or replace function app.begin_biometric_inventory_read(p_command uuid)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype; v_dev public.biometric_devices%rowtype;
begin
  select * into v_cmd from public.biometric_device_commands where id=p_command and kind='sync_users' and status='sent';
  if not found then return; end if;
  select * into v_dev from public.biometric_devices where serial=v_cmd.device_serial
    and organization_id=v_cmd.organization_id and integration_id=v_cmd.integration_id for key share;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  delete from app.biometric_inventory_reads where device_id=v_dev.id;
  insert into app.biometric_inventory_reads(device_id,command_id,expected_count)
    values(v_dev.id,v_cmd.id,case when v_dev.push_dialect='tna'
      and v_dev.reported_user_count_at>=clock_timestamp()-interval '2 minutes' then v_dev.reported_user_count end);
  update public.biometric_devices set users_synced_at=null where id=v_dev.id;
end $$;

create or replace function public.record_biometric_inventory_ids(p_serial text,p_pins text[],p_device_cmd_id bigint default null)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_dev public.biometric_devices%rowtype; v_read app.biometric_inventory_reads%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pins is null or cardinality(p_pins)>1000 or exists(select 1 from unnest(p_pins) pin
    where pin is null or pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$') then
    raise exception 'Invalid inventory batch' using errcode='22023';
  end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,''))) for key share;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  select r.* into v_read from app.biometric_inventory_reads r join public.biometric_device_commands c on c.id=r.command_id
    where r.device_id=v_dev.id and r.status='collecting' and c.status='sent' and c.kind='sync_users'
      and c.device_serial=v_dev.serial and c.organization_id=v_dev.organization_id and c.integration_id=v_dev.integration_id
      and ((p_device_cmd_id is not null and c.device_cmd_id=p_device_cmd_id) or (p_device_cmd_id is null and v_dev.push_dialect='tna'))
    for update of r;
  if not found then return false; end if;
  insert into app.biometric_inventory_read_ids(command_id,enrollment_id)
    select distinct v_read.command_id,p from unnest(p_pins) p on conflict do nothing;
  update app.biometric_inventory_reads set received_count=(select count(*) from app.biometric_inventory_read_ids where command_id=v_read.command_id)
    where device_id=v_dev.id;
  if (select received_count from app.biometric_inventory_reads where device_id=v_dev.id)>100000 then
    raise exception 'Too many device users' using errcode='22023';
  end if;
  return true;
end $$;

create or replace function app.finish_biometric_inventory_read(p_command uuid,p_return integer)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_read app.biometric_inventory_reads%rowtype; v_dev public.biometric_devices%rowtype;
  v_expected integer; v_count integer; v_completed timestamptz;
begin
  select d.* into v_dev from public.biometric_devices d join app.biometric_inventory_reads r on r.device_id=d.id
    where r.command_id=p_command for key share of d;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  select * into v_read from app.biometric_inventory_reads where command_id=p_command for update;
  if not found or v_read.status<>'collecting' then return false; end if;
  v_expected:=case when v_dev.push_dialect='acc' and p_return>=0 then p_return
    when v_dev.push_dialect='tna' and p_return=0 then v_read.expected_count end;
  select count(*) into v_count from app.biometric_inventory_read_ids where command_id=p_command;
  if v_expected is null or v_expected>100000 or v_expected<>v_count
    or (v_dev.push_dialect='acc' and v_dev.reported_user_count_at>=v_read.started_at-interval '2 minutes'
      and v_dev.reported_user_count<>v_expected) then
    update app.biometric_inventory_reads set status='failed',received_count=v_count,
      expected_count=case when v_expected between 0 and 100000 then v_expected end,
      error_code='incomplete_or_count_mismatch' where command_id=p_command;
    return false;
  end if;
  -- Promote only the complete snapshot, in this same transaction. No partial read becomes authoritative.
  delete from public.biometric_device_users u where u.integration_id=v_dev.integration_id
    and u.organization_id=v_dev.organization_id and u.device_serial=v_dev.serial
    and not exists(select 1 from app.biometric_inventory_read_ids i where i.command_id=p_command and i.enrollment_id=u.enrollment_id);
  insert into public.biometric_device_users(organization_id,integration_id,device_serial,enrollment_id)
    select v_dev.organization_id,v_dev.integration_id,v_dev.serial,i.enrollment_id from app.biometric_inventory_read_ids i where i.command_id=p_command
    on conflict(integration_id,device_serial,enrollment_id) do update set confirmed_at=clock_timestamp();
  insert into public.biometric_enrollment_ids(organization_id,integration_id,enrollment_id,holder,source,origin_device_serial)
    select v_dev.organization_id,v_dev.integration_id,i.enrollment_id,'unassigned','synced',v_dev.serial
      from app.biometric_inventory_read_ids i where i.command_id=p_command on conflict(integration_id,enrollment_id) do nothing;
  -- Absence revokes stale ownership for writes/attendance. A later reappearance cannot silently reactivate it.
  update public.biometric_device_enrollments e set enabled=false,is_present=false,
    face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
    fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,card_status='none',card_enrolled_at=null
    where e.device_id=v_dev.id and e.is_present and not exists(select 1 from app.biometric_inventory_read_ids i
      where i.command_id=p_command and i.enrollment_id=e.enrollment_id);
  v_completed:=clock_timestamp();
  update app.biometric_inventory_reads set status='complete',received_count=v_count,expected_count=v_expected,
    completed_at=v_completed,error_code=null where command_id=p_command;
  update public.biometric_devices set users_synced_at=v_completed where id=v_dev.id;
  return true;
end $$;

create or replace function app.ensure_biometric_inventory_read(p_device uuid)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_dev public.biometric_devices%rowtype; v_id uuid;
begin
  select * into v_dev from public.biometric_devices where id=p_device and status='active';
  if not found or not app.smart_access_active(v_dev.organization_id) then return null; end if;
  select id into v_id from public.biometric_device_commands where device_serial=v_dev.serial and integration_id=v_dev.integration_id
    and kind='sync_users' and status in ('queued','sent') order by created_at limit 1;
  if v_id is not null then return v_id; end if;
  if exists(select 1 from public.biometric_device_commands where device_serial=v_dev.serial and integration_id=v_dev.integration_id
    and kind='sync_users' and status in ('failed','expired') and completed_at>now()-interval '30 seconds') then return null; end if;
  if v_dev.push_dialect='tna' and not exists(select 1 from public.biometric_device_commands where device_serial=v_dev.serial
    and integration_id=v_dev.integration_id and kind='info' and status in ('queued','sent')) then
    insert into public.biometric_device_commands(organization_id,integration_id,device_serial,kind,command_text,requested_by)
      values(v_dev.organization_id,v_dev.integration_id,v_dev.serial,'info',app.biometric_command_text_for('tna','info',null),auth.uid());
  end if;
  insert into public.biometric_device_commands(organization_id,integration_id,device_serial,kind,command_text,requested_by)
    values(v_dev.organization_id,v_dev.integration_id,v_dev.serial,'sync_users',app.biometric_command_text_for(v_dev.push_dialect,'sync_users',null),auth.uid())
    returning id into v_id;
  return v_id;
exception when unique_violation then
  select id into v_id from public.biometric_device_commands where device_serial=v_dev.serial and integration_id=v_dev.integration_id
    and kind='sync_users' and status in ('queued','sent') order by created_at limit 1;
  return v_id;
end $$;

-- Old timestamps did not prove complete persistence. Force the next requested read to establish a verified snapshot.
update public.biometric_devices set users_synced_at=null;

create or replace function app.reset_biometric_inventory_registration()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if new.serial is distinct from old.serial or new.status is distinct from old.status then
    perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||old.id::text,0));
    delete from app.biometric_inventory_reads where device_id=old.id;
    new.users_synced_at:=null;
    new.reported_user_count_at:=null;
  end if;
  return new;
end $$;
drop trigger if exists reset_biometric_inventory_registration on public.biometric_devices;
create trigger reset_biometric_inventory_registration before update of serial,status on public.biometric_devices
  for each row execute function app.reset_biometric_inventory_registration();

-- Readiness is checked at both queueing and actual dispatch.

create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_identity public.biometric_device_enrollments%rowtype;
begin
  if new.kind in ('info','sync_users') then return new; end if;
  select e.* into v_identity from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id=e.device_id and d.serial=new.device_serial
   where e.organization_id=new.organization_id and e.integration_id=new.integration_id
     and e.enrollment_id=new.enrollment_id and e.member_id=new.member_id
     and (e.enabled or new.kind in ('delete_user','delete_authorization'))
     and d.status='active';
  if not found or (new.device_enrollment_id is not null and new.device_enrollment_id<>v_identity.id) then
    raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode='22023';
  end if;
  new.device_enrollment_id:=v_identity.id;
  if app.biometric_inventory_ready(v_identity.device_id) then
    select r.completed_at,r.command_id into new.inventory_verified_at,new.inventory_read_command_id
      from app.biometric_inventory_reads r where r.device_id=v_identity.device_id;
  end if;
  return new;
end $$;

create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_device_enrollments%rowtype;
  v_preferred_source text;
  v_number bigint;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind in ('upsert_user','enroll_face','enroll_fingerprint') and not app.biometric_inventory_ready(v_dev.id) then
    raise exception 'MyFitDesk is reading the complete user list on this device. Try again in a minute.' using errcode='55000';
  end if;
  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    return app.ensure_biometric_inventory_read(v_dev.id);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- Ownership is local to this device; a preferred gym ID is only a starting number.
    perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
    select * into v_ledger from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
    if found then
      if not v_ledger.enabled then
        raise exception 'Link this member to this device again before enrolling.' using errcode='22023';
      end if;
      v_enrollment:=v_ledger.enrollment_id;
    else
      -- A known gym ID never bypasses reading a different device first.
      if v_dev.users_synced_at is null or v_dev.users_synced_at<now()-interval '12 hours'
        or exists(select 1 from public.biometric_device_commands c where c.integration_id=v_dev.integration_id
          and c.device_serial=v_serial and c.kind='sync_users' and c.status in ('queued','sent')) then
        raise exception 'MyFitDesk is reading the users on this device. Try again in a minute.' using errcode='55000';
      end if;
      select e.essl_enrollment_id,l.source into v_enrollment,v_preferred_source
        from public.member_biometric_enrollments e join public.biometric_enrollment_ids l
          on l.integration_id=e.integration_id and l.enrollment_id=e.essl_enrollment_id
        where e.integration_id=v_dev.integration_id and e.member_id=p_member_id;
      if v_enrollment is null then
        v_enrollment:=(public.allocate_biometric_enrollment(p_member_id,p_device_id)->>'enrollment_id');
        v_preferred_source:='allocated';
      end if;
      if v_preferred_source<>'allocated' then
        raise exception 'Link the member to their ID on this device before enrolling.' using errcode='22023';
      end if;
      if exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
          and u.device_serial=v_serial and u.enrollment_id=v_enrollment)
        or exists(select 1 from public.biometric_device_enrollments e where e.device_id=v_dev.id and e.enrollment_id=v_enrollment) then
        -- The preferred number belongs to somebody on this device. Reserve a different free PIN.
        with taken as (
          select u.enrollment_id as pin from public.biometric_device_users u
            where u.integration_id=v_dev.integration_id and u.device_serial=v_serial
          union select e.enrollment_id from public.biometric_device_enrollments e where e.device_id=v_dev.id
        ), candidates as (
          select 1::bigint n union select pin::bigint+1 from taken where pin ~ '^[0-9]{1,9}$'
        ) select min(n) into v_number from candidates where n between 1 and 999999999
            and not exists(select 1 from taken where pin=n::text);
        if v_number is null then raise exception 'No free device IDs are left.' using errcode='53400'; end if;
        v_enrollment:=v_number::text;
      end if;
      insert into public.biometric_device_enrollments
        (device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,source,confirmed_by)
        values(v_dev.id,v_serial,v_dev.organization_id,v_dev.integration_id,v_enrollment,p_member_id,'allocated',auth.uid())
        returning * into v_ledger;
    end if;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    if p_kind = 'upsert_user' then
      v_text := app.biometric_upsert_text(v_dev.push_dialect, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id);
    else
      v_text := app.biometric_command_text_for(
        v_dev.push_dialect, p_kind, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);
    end if;

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not v_ledger.is_present
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_upsert_text(v_dev.push_dialect, v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;

create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_serial,0));

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e join public.members m on m.id=e.member_id
          and m.organization_id=e.organization_id
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id
          and (e.enabled or c.kind in ('delete_user','delete_authorization'))
          and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')));

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  if v_cmd.kind not in ('info','sync_users','query_user') then
    -- A previously free reservation appearing in the fresh inventory is a collision, not ownership.
    if app.biometric_inventory_ready(v_dev.id) and exists(
      select 1 from public.biometric_device_enrollments e join app.biometric_inventory_reads r on r.device_id=e.device_id
      join app.biometric_inventory_read_ids i on i.command_id=r.command_id and i.enrollment_id=e.enrollment_id
      where e.id=v_cmd.device_enrollment_id and not e.is_present) then
      update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This device ID now exists. Confirm who it belongs to before trying again.' where id=v_cmd.id;
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='Device ID ownership needs confirmation.'
        where device_enrollment_id=v_cmd.device_enrollment_id and status='queued';
      if not exists(select 1 from public.biometric_device_commands where device_enrollment_id=v_cmd.device_enrollment_id
          and kind not in ('info','sync_users','query_user') and attempts>0) then
        delete from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and source='allocated' and not is_present;
      end if;
      return null;
    end if;
    if not app.biometric_write_inventory_allowed(v_cmd.id) then
      perform app.ensure_biometric_inventory_read(v_dev.id);
      select * into v_cmd from public.biometric_device_commands
        where device_serial=v_serial and organization_id=v_dev.organization_id and status='queued' and kind in ('info','sync_users')
        order by created_at,device_cmd_id limit 1 for update skip locked;
      if not found then return null; end if;
    elsif app.biometric_inventory_ready(v_dev.id) then
      update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
        from app.biometric_inventory_reads r where c.id=v_cmd.id and r.device_id=v_dev.id;
      if v_cmd.kind in ('upsert_user','delete_user') then
        update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
          from app.biometric_inventory_reads r where c.device_enrollment_id=v_cmd.device_enrollment_id and c.status='queued'
            and r.device_id=v_dev.id and c.kind in ('authorize_user','enroll_face','enroll_fingerprint','delete_authorization');
      end if;
    end if;
  end if;

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if v_cmd.kind='sync_users' then perform app.begin_biometric_inventory_read(v_cmd.id); end if;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

create or replace function public.complete_biometric_command(
  p_serial text,
  p_device_cmd_id bigint,
  p_return_code integer,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean;
  v_credential text;
  v_detail text := p_detail;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  -- A read answers with how many rows it found (0 or more); everything else answers 0 for success.
  v_ok := case when v_cmd.kind in ('sync_users', 'query_user') then p_return_code >= 0 else p_return_code = 0 end;

  -- A face enrolment the device refused because it had only just reconnected is simply asked again,
  -- a few seconds later (the device checks in every few seconds), up to 4 tries in all.
  if v_cmd.kind = 'enroll_face' and p_return_code = -12 and v_cmd.attempts < 4 then
    update public.biometric_device_commands
       set status = 'queued', sent_at = null, result_code = p_return_code,
           result_detail = 'The device was busy; trying again.'
     where id = v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, 'face', 'pending');
    return jsonb_build_object('found', true, 'status', 'queued', 'changed', true);
  end if;

  if v_cmd.kind = 'enroll_face' and not v_ok then
    v_detail := coalesce(
      case p_return_code
        when 5 then 'This face is already on the device under another ID.'
        when 6 then 'Nobody presented a face in time. Ask the member to look at the device and try again.'
        when -12 then 'The device was busy. Try again in a moment.'
      end,
      p_detail);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(v_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    update public.biometric_device_enrollments set is_present=true
      where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  -- The device no longer holds this ID. Once no device does, the biometrics are gone too. The ID
  -- itself stays with the member.
  if v_ok and v_cmd.kind = 'delete_user' then
    delete from public.biometric_device_users
     where integration_id = v_cmd.integration_id and device_serial = v_serial and enrollment_id = v_cmd.enrollment_id;
    update public.biometric_device_enrollments
       set is_present=false,face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
           fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,
           card_status='none',card_enrolled_at=null
     where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
  end if;

  -- The users arrive in uploads BEFORE the device reports the command done, so by now the
  -- ledger holds them: the device's list has been read.
  if v_ok and v_cmd.kind = 'sync_users' then
    v_ok:=app.finish_biometric_inventory_read(v_cmd.id,p_return_code);
    if not v_ok then
      update public.biometric_device_commands set status='failed',result_detail='The complete device user list was not saved. MyFitDesk will read it again.' where id=v_cmd.id;
    end if;
  end if;
  if not v_ok and v_cmd.kind='upsert_user' then
    update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The device did not finish creating the user.'
      where device_enrollment_id=v_cmd.device_enrollment_id and status='queued' and kind in ('authorize_user','enroll_face','enroll_fingerprint','set_validity');
    perform app.biometric_revert_device_credential(v_dev.id,v_cmd.enrollment_id,'face');
    perform app.biometric_revert_device_credential(v_dev.id,v_cmd.enrollment_id,'fingerprint');
  end if;
  if v_cmd.kind in ('upsert_user','delete_user') then
    perform app.invalidate_biometric_inventory(v_dev.id,case when v_ok then v_cmd.id end);
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

create or replace function public.prepare_device_for_enrollment(p_device_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    return false;
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id)
     or not app.smart_access_active(v_dev.organization_id) then
    return false;
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    return false;
  end if;
  if app.biometric_inventory_ready(v_dev.id) then return false; end if;
  return app.ensure_biometric_inventory_read(v_dev.id) is not null;
end;
$$;

create or replace function public.biometric_note_device_ids(p_serial text, p_pins text[], p_source text default 'discovered')
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_added integer := 0;
  v_new_ids boolean;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or p_pins is null then
    return 0;
  end if;
  if p_source not in ('discovered', 'synced') then
    raise exception 'Unknown source' using errcode = '22023';
  end if;
  if coalesce(array_length(p_pins, 1), 0) > 1000 then
    raise exception 'At most 1000 IDs per call' using errcode = '22023';
  end if;

  select exists(select 1 from unnest(p_pins) p where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    and not exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
      and u.device_serial=v_serial and u.enrollment_id=btrim(p))) into v_new_ids;
  with ins as (
    insert into public.biometric_enrollment_ids
      (organization_id, integration_id, enrollment_id, holder, source, origin_device_serial)
    select distinct v_dev.organization_id, v_dev.integration_id, btrim(p), 'unassigned', p_source, v_serial
      from unnest(p_pins) p
     where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
    on conflict (integration_id, enrollment_id) do nothing
    returning 1
  )
  select count(*) into v_added from ins;

  -- This device holds every one of these IDs, new to the ledger or not.
  insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
  select distinct v_dev.organization_id, v_dev.integration_id, v_serial, btrim(p)
    from unnest(p_pins) p
   where btrim(p) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
  on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  if v_new_ids then perform app.invalidate_biometric_inventory(v_dev.id); end if;
  return v_added;
end;
$$;

-- Private helpers are not callable through client roles. Receiver RPCs require service role.
do $permissions$
declare f record;
begin
  for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app' and p.proname in ('biometric_inventory_ready','invalidate_biometric_inventory',
      'biometric_write_inventory_allowed','begin_biometric_inventory_read','finish_biometric_inventory_read',
      'ensure_biometric_inventory_read','reset_biometric_inventory_registration','biometric_command_identity_guard')
  loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $permissions$;
revoke all on function public.invalidate_biometric_device_inventory(text),public.biometric_note_user_count(text,integer),
  public.record_biometric_inventory_ids(text,text[],bigint) from public,anon,authenticated;
grant execute on function public.invalidate_biometric_device_inventory(text),public.biometric_note_user_count(text,integer),
  public.record_biometric_inventory_ids(text,text[],bigint) to service_role;


-- ==================== 0136_verified_biometric_installation.sql ====================
-- 0136: AC face capture is not installation. No template or photo is stored here.
-- Requires 0135. Does not queue device writes.
alter table public.biometric_device_commands
  add column if not exists capture_completed_at timestamptz,
  add column if not exists handback_device_cmd_id bigint unique,
  add column if not exists handback_result_code integer,
  add column if not exists handback_completed_at timestamptz;
create sequence if not exists app.biometric_handback_command_ids as bigint
  start with 2000000000 minvalue 2000000000 maxvalue 2147483646 no cycle;
-- Ordinary queue IDs must never enter the relay installation-ID range.
do $range$ begin
  execute format('alter sequence %s maxvalue 1999999999',pg_get_serial_sequence('public.biometric_device_commands','device_cmd_id'));
end $range$;
revoke all on sequence app.biometric_handback_command_ids from public,anon,authenticated,service_role;
alter table public.biometric_device_enrollments
  add column if not exists face_preverification_reported_at timestamptz;
alter table public.biometric_device_enrollments drop constraint if exists biometric_device_enrollments_face_status_check;
alter table public.biometric_device_enrollments add constraint biometric_device_enrollments_face_status_check
  check(face_status in ('none','pending','awaiting_device','installing','unverified','enrolled','failed'));
-- Historical AC capture responses did not prove installation. Keep the reported date for audit,
-- but never describe it as verified. Existing physical credentials are untouched.
update public.biometric_device_enrollments e set face_preverification_reported_at=e.face_enrolled_at,
  face_enrolled_at=null,face_status=case when e.face_status='enrolled' then 'unverified' else e.face_status end
  from public.biometric_devices d where d.id=e.device_id and d.push_dialect='acc' and e.face_enrolled_at is not null;

create or replace function public.prepare_biometric_handback(p_serial text,p_pin text)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  select q.* into v_cmd from public.biometric_device_commands q
    join public.biometric_devices d on d.serial=q.device_serial and d.organization_id=q.organization_id and d.integration_id=q.integration_id
    join public.biometric_device_enrollments e on e.id=q.device_enrollment_id and e.device_id=d.id
      and e.member_id=q.member_id and e.enrollment_id=q.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and q.kind='enroll_face' and q.enrollment_id=p_pin and q.status='sent'
      and q.sent_at>=clock_timestamp()-interval '10 minutes' and q.handback_authorized_at is null
    order by q.sent_at desc limit 1 for update of q;
  if not found then return null; end if;
  update public.biometric_device_commands set handback_authorized_at=clock_timestamp(),
    handback_device_cmd_id=nextval('app.biometric_handback_command_ids'),
    result_detail='Face captured. Waiting for the device to confirm it is saved.'
    where id=v_cmd.id returning * into v_cmd;
  perform app.biometric_set_device_credential((select id from biometric_devices where serial=v_cmd.device_serial),v_cmd.enrollment_id,'face','installing');
  return jsonb_build_object('command_id',v_cmd.id,'device_cmd_id',v_cmd.handback_device_cmd_id);
end $$;

create or replace function public.validate_biometric_handback(p_serial text,p_device_cmd_id bigint)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  return exists(select 1 from public.biometric_device_commands c
    join public.biometric_devices d on d.serial=c.device_serial and d.integration_id=c.integration_id and d.organization_id=c.organization_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id and e.device_id=d.id
      and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and c.kind='enroll_face' and c.status='sent' and c.handback_device_cmd_id=p_device_cmd_id
      and c.handback_authorized_at>=clock_timestamp()-interval '2 minutes'
      and c.sent_at>=clock_timestamp()-interval '10 minutes');
end $$;

create or replace function app.complete_biometric_command_before_install(
  p_serial text,
  p_device_cmd_id bigint,
  p_return_code integer,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean;
  v_credential text;
  v_detail text := p_detail;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  -- A read answers with how many rows it found (0 or more); everything else answers 0 for success.
  v_ok := case when v_cmd.kind in ('sync_users', 'query_user') then p_return_code >= 0 else p_return_code = 0 end;

  -- A face enrolment the device refused because it had only just reconnected is simply asked again,
  -- a few seconds later (the device checks in every few seconds), up to 4 tries in all.
  if v_cmd.kind = 'enroll_face' and p_return_code = -12 and v_cmd.attempts < 4 then
    update public.biometric_device_commands
       set status = 'queued', sent_at = null, result_code = p_return_code,
           result_detail = 'The device was busy; trying again.'
     where id = v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, 'face', 'pending');
    return jsonb_build_object('found', true, 'status', 'queued', 'changed', true);
  end if;

  if v_cmd.kind = 'enroll_face' and not v_ok then
    v_detail := coalesce(
      case p_return_code
        when 5 then 'This face is already on the device under another ID.'
        when 6 then 'Nobody presented a face in time. Ask the member to look at the device and try again.'
        when -12 then 'The device was busy. Try again in a moment.'
      end,
      p_detail);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(v_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    update public.biometric_device_enrollments set is_present=true
      where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  -- The device no longer holds this ID. Once no device does, the biometrics are gone too. The ID
  -- itself stays with the member.
  if v_ok and v_cmd.kind = 'delete_user' then
    delete from public.biometric_device_users
     where integration_id = v_cmd.integration_id and device_serial = v_serial and enrollment_id = v_cmd.enrollment_id;
    update public.biometric_device_enrollments
       set is_present=false,face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
           fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,
           card_status='none',card_enrolled_at=null
     where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
  end if;

  -- The users arrive in uploads BEFORE the device reports the command done, so by now the
  -- ledger holds them: the device's list has been read.
  if v_ok and v_cmd.kind = 'sync_users' then
    v_ok:=app.finish_biometric_inventory_read(v_cmd.id,p_return_code);
    if not v_ok then
      update public.biometric_device_commands set status='failed',result_detail='The complete device user list was not saved. MyFitDesk will read it again.' where id=v_cmd.id;
    end if;
  end if;
  if not v_ok and v_cmd.kind='upsert_user' then
    update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The device did not finish creating the user.'
      where device_enrollment_id=v_cmd.device_enrollment_id and status='queued' and kind in ('authorize_user','enroll_face','enroll_fingerprint','set_validity');
    perform app.biometric_revert_device_credential(v_dev.id,v_cmd.enrollment_id,'face');
    perform app.biometric_revert_device_credential(v_dev.id,v_cmd.enrollment_id,'fingerprint');
  end if;
  if v_cmd.kind in ('upsert_user','delete_user') then
    perform app.invalidate_biometric_inventory(v_dev.id,case when v_ok then v_cmd.id end);
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;

create or replace function public.complete_biometric_command(p_serial text,p_device_cmd_id bigint,p_return_code integer,p_detail text default null)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype; v_dev public.biometric_devices%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,'')));
  if not found then return jsonb_build_object('found',false); end if;
  -- A relay installation ID is globally allocated, never inferred from a PIN or a timestamp.
  if p_device_cmd_id between 2000000000 and 2147483646 then
    select * into v_cmd from public.biometric_device_commands where handback_device_cmd_id=p_device_cmd_id
      and device_serial=v_dev.serial and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id for update;
    if not found then return jsonb_build_object('found',false); end if;
    if v_cmd.status<>'sent' or v_cmd.handback_completed_at is not null then
      return jsonb_build_object('found',true,'changed',false,'status',v_cmd.status);
    end if;
    if not public.validate_biometric_handback(p_serial,p_device_cmd_id) then
      update public.biometric_device_commands set status='failed',completed_at=now(),
        result_detail='Face installation could not be confirmed. Try enrolling again.' where id=v_cmd.id;
      -- A disabled identity must not regain credential state after unlink or replacement.
      if exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and enabled) then
        perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face','failed');
      end if;
      return jsonb_build_object('found',true,'changed',true,'status','failed');
    end if;
    update public.biometric_device_commands set handback_completed_at=clock_timestamp(),handback_result_code=p_return_code,
      status=case when p_return_code=0 then 'succeeded' else 'failed' end,completed_at=now(),
      result_detail=case when p_return_code=0 then 'The device confirmed the face was saved.' else 'The device did not save the face. Try enrolling again.' end
      where id=v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face',case when p_return_code=0 then 'enrolled' else 'failed' end,p_return_code=0);
    return jsonb_build_object('found',true,'changed',true,'status',case when p_return_code=0 then 'succeeded' else 'failed' end);
  end if;
  select * into v_cmd from public.biometric_device_commands where device_serial=v_dev.serial
    and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id and device_cmd_id=p_device_cmd_id for update;
  if found and v_dev.push_dialect='acc' and v_cmd.kind='enroll_face' and v_cmd.status='sent' and p_return_code=0 then
    update public.biometric_device_commands set capture_completed_at=clock_timestamp(),result_code=0,
      result_detail='Face captured. Waiting for the device to confirm it is saved.' where id=v_cmd.id;
    if v_cmd.handback_authorized_at is not null then
      perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face','installing');
    end if;
    return jsonb_build_object('found',true,'changed',true,'status','sent');
  end if;
  return app.complete_biometric_command_before_install(p_serial,p_device_cmd_id,p_return_code,p_detail);
end $$;

create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_serial,0));

  -- A lost in-memory handback or missing installation acknowledgement needs a retry, not success.
  for v_stale in update public.biometric_device_commands c set status='failed',completed_at=now(),
      result_detail='The device did not confirm saving the face. Try enrolling again.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.kind='enroll_face' and c.status='sent'
      and c.handback_authorized_at<now()-interval '2 minutes' and c.handback_completed_at is null
    returning c.enrollment_id
  loop
    perform app.biometric_set_device_credential(v_dev.id,v_stale.enrollment_id,'face','failed');
  end loop;

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e join public.members m on m.id=e.member_id
          and m.organization_id=e.organization_id
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id
          and (e.enabled or c.kind in ('delete_user','delete_authorization'))
          and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')));

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  if v_cmd.kind not in ('info','sync_users','query_user') then
    -- A previously free reservation appearing in the fresh inventory is a collision, not ownership.
    if app.biometric_inventory_ready(v_dev.id) and exists(
      select 1 from public.biometric_device_enrollments e join app.biometric_inventory_reads r on r.device_id=e.device_id
      join app.biometric_inventory_read_ids i on i.command_id=r.command_id and i.enrollment_id=e.enrollment_id
      where e.id=v_cmd.device_enrollment_id and not e.is_present) then
      update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This device ID now exists. Confirm who it belongs to before trying again.' where id=v_cmd.id;
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='Device ID ownership needs confirmation.'
        where device_enrollment_id=v_cmd.device_enrollment_id and status='queued';
      if not exists(select 1 from public.biometric_device_commands where device_enrollment_id=v_cmd.device_enrollment_id
          and kind not in ('info','sync_users','query_user') and attempts>0) then
        delete from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and source='allocated' and not is_present;
      end if;
      return null;
    end if;
    if not app.biometric_write_inventory_allowed(v_cmd.id) then
      perform app.ensure_biometric_inventory_read(v_dev.id);
      select * into v_cmd from public.biometric_device_commands
        where device_serial=v_serial and organization_id=v_dev.organization_id and status='queued' and kind in ('info','sync_users')
        order by created_at,device_cmd_id limit 1 for update skip locked;
      if not found then return null; end if;
    elsif app.biometric_inventory_ready(v_dev.id) then
      update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
        from app.biometric_inventory_reads r where c.id=v_cmd.id and r.device_id=v_dev.id;
      if v_cmd.kind in ('upsert_user','delete_user') then
        update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
          from app.biometric_inventory_reads r where c.device_enrollment_id=v_cmd.device_enrollment_id and c.status='queued'
            and r.device_id=v_dev.id and c.kind in ('authorize_user','enroll_face','enroll_fingerprint','delete_authorization');
      end if;
    end if;
  end if;

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if v_cmd.kind='sync_users' then perform app.begin_biometric_inventory_read(v_cmd.id); end if;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

-- Disable the old one-use authorization API: all installs need a tracked installation ID.
revoke all on function public.authorize_biometric_handback(text,text) from public,anon,authenticated,service_role;
revoke all on function app.complete_biometric_command_before_install(text,bigint,integer,text) from public,anon,authenticated,service_role;
revoke all on function public.prepare_biometric_handback(text,text),public.validate_biometric_handback(text,bigint) from public,anon,authenticated;
grant execute on function public.prepare_biometric_handback(text,text),public.validate_biometric_handback(text,bigint) to service_role;


-- ==================== 0137_reconcile_biometric_validity.sql ====================
-- 0137: preserve user credentials, contiguous membership dates, and reconcile door state.
-- Requires 0136. Existing-user date writes are gated until the firmware's sparse-update
-- preservation test is recorded. New-user creation remains separate and date constrained.
alter table public.biometric_devices add column if not exists validity_update_firmware text,
  add column if not exists validity_update_verified_at timestamptz;
alter table public.biometric_device_enrollments
  add column if not exists desired_valid_from date,add column if not exists desired_valid_until date,
  add column if not exists desired_validity_revision bigint not null default 0,
  add column if not exists confirmed_valid_from date,add column if not exists confirmed_valid_until date,
  add column if not exists confirmed_validity_revision bigint not null default 0,
  add column if not exists validity_confirmed_at timestamptz,add column if not exists validity_evaluated_at timestamptz,
  add column if not exists validity_last_error text;
alter table public.biometric_device_commands add column if not exists validity_start_date date,
  add column if not exists validity_end_date date,add column if not exists validity_revision bigint;

create or replace function app.biometric_validity_supported(p_device uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select exists(select 1 from public.biometric_devices where id=p_device and status='active' and push_dialect='acc'
   and validity_update_verified_at is not null and nullif(firmware,'') is not null and validity_update_firmware=firmware);
$$;

-- Merge only overlapping/adjacent active periods. A later booking never opens a gap.
create or replace function app.member_door_window_at(p_member_id uuid,p_today date)
returns table(start_date date,end_date date) language sql stable security definer set search_path=public,app,pg_temp as $$
 with periods as (
   select s.start_date,s.end_date,max(s.end_date) over(order by s.start_date,s.end_date rows between unbounded preceding and 1 preceding) prior_end
   from public.member_subscriptions s join public.members m on m.id=s.member_id and m.organization_id=s.organization_id
   where m.id=p_member_id and m.deleted_at is null and s.deleted_at is null and s.status='active'
     and s.end_date>=p_today and s.start_date<=s.end_date
 ), islands as (
   select *,sum(case when prior_end is null or start_date>prior_end+1 then 1 else 0 end) over(order by start_date,end_date) grp from periods
 ), windows as (select min(start_date) first_day,max(end_date) last_day from islands group by grp),
 chosen as (select first_day,last_day from windows order by first_day limit 1)
 select first_day,last_day from chosen union all select null::date,p_today-1 where not exists(select 1 from chosen);
$$;
create or replace function app.member_door_window(p_member_id uuid)
returns table(start_date date,end_date date) language sql stable security definer set search_path=public,app,pg_temp as $$
 select * from app.member_door_window_at(p_member_id,(now() at time zone 'Asia/Kolkata')::date);
$$;

-- Deliberately no Name, Group, Privilege, CardNo or Password in an existing-user date update.
-- Firmware capability must be verified separately before dispatch is enabled.
create or replace function app.biometric_validity_text(p_pin text,p_start date,p_end date)
returns text language plpgsql immutable set search_path=app,pg_temp as $$
begin
 if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' or p_end is null then raise exception 'Invalid device dates' using errcode='22023'; end if;
 return 'DATA UPDATE user Pin='||p_pin||E'\tStartTime='||app.biometric_door_date(p_start)||E'\tEndTime='||app.biometric_door_date(p_end);
end $$;

create or replace function app.queue_member_validity(p_member_id uuid,p_serial text default null)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare m public.members%rowtype; w record; e public.biometric_device_enrollments%rowtype; d record;
 v_done integer:=0; v_updated integer;
begin
 select * into m from public.members where id=p_member_id;
 if not found or m.deleted_at is not null or not app.smart_access_active(m.organization_id) then return 0; end if;
 select * into w from app.member_door_window(m.id);
 for d in select x.id,x.serial from public.biometric_devices x join public.biometric_device_enrollments i on i.device_id=x.id
   where i.member_id=m.id and i.organization_id=m.organization_id and i.enabled and x.status='active' and x.push_dialect='acc'
     and (p_serial is null or x.serial=upper(btrim(p_serial))) order by x.id
 loop
   perform pg_advisory_xact_lock(hashtextextended('essl-validity:'||d.id::text||':'||m.id::text,0));
   select * into e from public.biometric_device_enrollments where device_id=d.id and member_id=m.id and enabled for update;
   if not found then continue; end if;
   update public.biometric_device_enrollments set desired_valid_from=w.start_date,desired_valid_until=w.end_date,
     desired_validity_revision=desired_validity_revision+case when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision=0 then 1 else 0 end,
     validity_evaluated_at=clock_timestamp() where id=e.id returning * into e;
   -- A queued creation can still use a complete new-user row. Never rewrite an existing one.
   update public.biometric_device_commands set command_text=app.biometric_upsert_text('acc',e.enrollment_id,concat_ws(' ',m.first_name,m.last_name),m.id),
     validity_start_date=w.start_date,validity_end_date=w.end_date,validity_revision=e.desired_validity_revision
     where device_enrollment_id=e.id and kind='upsert_user' and status='queued' and not e.is_present;
   get diagnostics v_updated=row_count;
   if v_updated>0 then v_done:=v_done+1; continue; end if;
   if not e.is_present and not exists(select 1 from public.biometric_device_commands where device_enrollment_id=e.id and kind='upsert_user' and status='sent') then continue; end if;
   if e.confirmed_validity_revision=e.desired_validity_revision and e.validity_confirmed_at is not null then continue; end if;
   update public.biometric_device_commands set command_text=app.biometric_validity_text(e.enrollment_id,w.start_date,w.end_date),
     validity_start_date=w.start_date,validity_end_date=w.end_date,validity_revision=e.desired_validity_revision,
     expires_at=now()+interval '30 days'
     where device_enrollment_id=e.id and kind='set_validity' and status='queued';
   if found then v_done:=v_done+1; continue; end if;
   if exists(select 1 from public.biometric_device_commands where device_enrollment_id=e.id and kind='set_validity'
       and validity_revision=e.desired_validity_revision and (status='sent' or (status in ('failed','expired') and completed_at>now()-interval '30 seconds'))) then continue; end if;
   insert into public.biometric_device_commands(organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at,
     validity_start_date,validity_end_date,validity_revision)
     values(e.organization_id,e.integration_id,e.device_serial,e.id,'set_validity',e.enrollment_id,m.id,
       app.biometric_validity_text(e.enrollment_id,w.start_date,w.end_date),auth.uid(),now()+interval '30 days',w.start_date,w.end_date,e.desired_validity_revision)
     on conflict(integration_id,device_serial,(coalesce(enrollment_id,''))) where kind='set_validity' and status='queued' do nothing;
   v_done:=v_done+1;
 end loop;
 return v_done;
end $$;

create or replace function app.reconcile_biometric_validity(p_device uuid)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare r record; n integer:=0;
begin
 for r in select e.member_id,d.serial from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
   join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
   where e.device_id=p_device and e.enabled and d.status='active' and d.push_dialect='acc' and m.deleted_at is null
     and (e.validity_evaluated_at is null or e.validity_evaluated_at<now()-interval '5 minutes'
       or (e.validity_evaluated_at at time zone 'Asia/Kolkata')::date<>(now() at time zone 'Asia/Kolkata')::date)
   order by e.validity_evaluated_at nulls first,e.id limit 100
 loop n:=n+app.queue_member_validity(r.member_id,r.serial); end loop;
 return n;
end $$;

create or replace function app.biometric_subscription_validity_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
 begin
   if tg_op<>'INSERT' then perform app.queue_member_validity(old.member_id); end if;
   if tg_op='INSERT' or (tg_op='UPDATE' and new.member_id is distinct from old.member_id) then perform app.queue_member_validity(new.member_id); end if;
 exception when others then raise warning 'Door access update pending; reconciliation will retry.';
 end;
 return null;
end $$;
create or replace function app.biometric_identity_validity_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
 if new.enabled and new.member_id is not null then
   begin perform app.queue_member_validity(new.member_id,new.device_serial);
   exception when others then raise warning 'Door access update pending; reconciliation will retry.'; end;
 end if;
 return null;
end $$;
drop trigger if exists biometric_identity_validity_sync on public.biometric_device_enrollments;
create trigger biometric_identity_validity_sync after insert or update of enabled on public.biometric_device_enrollments
 for each row execute function app.biometric_identity_validity_sync();

create or replace function public.reconcile_member_door_access(p_member_id uuid,p_device_id uuid)
returns integer language plpgsql security definer set search_path=public,app,pg_temp as $$
declare d public.biometric_devices%rowtype;
begin
 select * into d from public.biometric_devices where id=p_device_id and status='active';
 if not found or auth.uid() is null or not app.is_owner_or_staff(d.organization_id)
   or not d.organization_id=any(app.current_user_org_ids()) or not app.smart_access_active(d.organization_id)
   or (not app.is_owner(d.organization_id) and not coalesce(d.branch_id=any(app.current_user_branch_ids()),false))
   or not exists(select 1 from public.members m join public.biometric_device_enrollments e on e.member_id=m.id
     where m.id=p_member_id and m.organization_id=d.organization_id and m.deleted_at is null
       and m.branch_id=any(app.current_user_branch_ids()) and e.device_id=d.id and e.enabled) then
   raise exception 'You cannot update access for this member on this device.' using errcode='42501';
 end if;
 update public.biometric_device_enrollments set validity_evaluated_at=null where device_id=d.id and member_id=p_member_id;
 return app.queue_member_validity(p_member_id,d.serial);
end $$;

create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_identity public.biometric_device_enrollments%rowtype; w record;
begin
  if new.kind in ('info','sync_users') then return new; end if;
  select e.* into v_identity from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id=e.device_id and d.serial=new.device_serial
   where e.organization_id=new.organization_id and e.integration_id=new.integration_id
     and e.enrollment_id=new.enrollment_id and e.member_id=new.member_id
     and (e.enabled or new.kind in ('delete_user','delete_authorization'))
     and d.status='active';
  if not found or (new.device_enrollment_id is not null and new.device_enrollment_id<>v_identity.id) then
    raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode='22023';
  end if;
  new.device_enrollment_id:=v_identity.id;
  if app.biometric_inventory_ready(v_identity.device_id) then
    select r.completed_at,r.command_id into new.inventory_verified_at,new.inventory_read_command_id
      from app.biometric_inventory_reads r where r.device_id=v_identity.device_id;
  end if;
  if new.kind in ('upsert_user','set_validity') then
    if new.kind='upsert_user' and v_identity.is_present then
      raise exception 'This user already exists. Update access without replacing their saved details.' using errcode='22023';
    end if;
    select * into w from app.member_door_window(new.member_id);
    update public.biometric_device_enrollments set desired_valid_from=w.start_date,desired_valid_until=w.end_date,
      desired_validity_revision=desired_validity_revision+case when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision=0 then 1 else 0 end,
      validity_evaluated_at=clock_timestamp() where id=v_identity.id returning * into v_identity;
    new.validity_start_date:=w.start_date;new.validity_end_date:=w.end_date;new.validity_revision:=v_identity.desired_validity_revision;
    if new.kind='set_validity' then new.command_text:=app.biometric_validity_text(new.enrollment_id,w.start_date,w.end_date); end if;
  end if;
  return new;
end $$;

create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_serial,0));

  -- A lost in-memory handback or missing installation acknowledgement needs a retry, not success.
  for v_stale in update public.biometric_device_commands c set status='failed',completed_at=now(),
      result_detail='The device did not confirm saving the face. Try enrolling again.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.kind='enroll_face' and c.status='sent'
      and c.handback_authorized_at<now()-interval '2 minutes' and c.handback_completed_at is null
    returning c.enrollment_id
  loop
    perform app.biometric_set_device_credential(v_dev.id,v_stale.enrollment_id,'face','failed');
  end loop;

  perform app.reconcile_biometric_validity(v_dev.id);

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e join public.members m on m.id=e.member_id
          and m.organization_id=e.organization_id
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id
          and (e.enabled or c.kind in ('delete_user','delete_authorization'))
          and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')));

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
     and (kind<>'set_validity' or app.biometric_validity_supported(v_dev.id))
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  -- Recompute the chosen write immediately, even if a trigger failed or this identity
  -- was evaluated recently. Offline queue text must never send an obsolete access window.
  if v_cmd.kind in ('upsert_user','set_validity') and v_dev.push_dialect='acc' then
    perform app.queue_member_validity(v_cmd.member_id,v_serial);
    select * into v_cmd from public.biometric_device_commands where id=v_cmd.id;
    if v_cmd.kind='set_validity' and exists(select 1 from public.biometric_device_enrollments e
      where e.id=v_cmd.device_enrollment_id and e.validity_confirmed_at is not null
        and e.confirmed_validity_revision=e.desired_validity_revision) then
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='These access dates are already confirmed.' where id=v_cmd.id;
      return null;
    end if;
  end if;
  -- A previously-created user must never be overwritten by a queued full-row creation.
  if v_cmd.kind='upsert_user' and exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and is_present) then
    update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This user already exists. Update access without replacing saved details.' where id=v_cmd.id;
    return null;
  end if;
  if v_cmd.kind not in ('info','sync_users','query_user') then
    -- A previously free reservation appearing in the fresh inventory is a collision, not ownership.
    if app.biometric_inventory_ready(v_dev.id) and exists(
      select 1 from public.biometric_device_enrollments e join app.biometric_inventory_reads r on r.device_id=e.device_id
      join app.biometric_inventory_read_ids i on i.command_id=r.command_id and i.enrollment_id=e.enrollment_id
      where e.id=v_cmd.device_enrollment_id and not e.is_present) then
      update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This device ID now exists. Confirm who it belongs to before trying again.' where id=v_cmd.id;
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='Device ID ownership needs confirmation.'
        where device_enrollment_id=v_cmd.device_enrollment_id and status='queued';
      if not exists(select 1 from public.biometric_device_commands where device_enrollment_id=v_cmd.device_enrollment_id
          and kind not in ('info','sync_users','query_user') and attempts>0) then
        delete from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and source='allocated' and not is_present;
      end if;
      return null;
    end if;
    if not app.biometric_write_inventory_allowed(v_cmd.id) then
      perform app.ensure_biometric_inventory_read(v_dev.id);
      select * into v_cmd from public.biometric_device_commands
        where device_serial=v_serial and organization_id=v_dev.organization_id and status='queued' and kind in ('info','sync_users')
        order by created_at,device_cmd_id limit 1 for update skip locked;
      if not found then return null; end if;
    elsif app.biometric_inventory_ready(v_dev.id) then
      update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
        from app.biometric_inventory_reads r where c.id=v_cmd.id and r.device_id=v_dev.id;
      if v_cmd.kind in ('upsert_user','delete_user') then
        update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
          from app.biometric_inventory_reads r where c.device_enrollment_id=v_cmd.device_enrollment_id and c.status='queued'
            and r.device_id=v_dev.id and c.kind in ('authorize_user','enroll_face','enroll_fingerprint','delete_authorization');
      end if;
    end if;
  end if;

  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if v_cmd.kind='sync_users' then perform app.begin_biometric_inventory_read(v_cmd.id); end if;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

create or replace function public.complete_biometric_command(p_serial text,p_device_cmd_id bigint,p_return_code integer,p_detail text default null)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype; v_dev public.biometric_devices%rowtype; v_result jsonb;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,'')));
  if not found then return jsonb_build_object('found',false); end if;
  -- A relay installation ID is globally allocated, never inferred from a PIN or a timestamp.
  if p_device_cmd_id between 2000000000 and 2147483646 then
    select * into v_cmd from public.biometric_device_commands where handback_device_cmd_id=p_device_cmd_id
      and device_serial=v_dev.serial and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id for update;
    if not found then return jsonb_build_object('found',false); end if;
    if v_cmd.status<>'sent' or v_cmd.handback_completed_at is not null then
      return jsonb_build_object('found',true,'changed',false,'status',v_cmd.status);
    end if;
    if not public.validate_biometric_handback(p_serial,p_device_cmd_id) then
      update public.biometric_device_commands set status='failed',completed_at=now(),
        result_detail='Face installation could not be confirmed. Try enrolling again.' where id=v_cmd.id;
      -- A disabled identity must not regain credential state after unlink or replacement.
      if exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and enabled) then
        perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face','failed');
      end if;
      return jsonb_build_object('found',true,'changed',true,'status','failed');
    end if;
    update public.biometric_device_commands set handback_completed_at=clock_timestamp(),handback_result_code=p_return_code,
      status=case when p_return_code=0 then 'succeeded' else 'failed' end,completed_at=now(),
      result_detail=case when p_return_code=0 then 'The device confirmed the face was saved.' else 'The device did not save the face. Try enrolling again.' end
      where id=v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face',case when p_return_code=0 then 'enrolled' else 'failed' end,p_return_code=0);
    return jsonb_build_object('found',true,'changed',true,'status',case when p_return_code=0 then 'succeeded' else 'failed' end);
  end if;
  select * into v_cmd from public.biometric_device_commands where device_serial=v_dev.serial
    and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id and device_cmd_id=p_device_cmd_id for update;
  if found and v_dev.push_dialect='acc' and v_cmd.kind='enroll_face' and v_cmd.status='sent' and p_return_code=0 then
    update public.biometric_device_commands set capture_completed_at=clock_timestamp(),result_code=0,
      result_detail='Face captured. Waiting for the device to confirm it is saved.' where id=v_cmd.id;
    if v_cmd.handback_authorized_at is not null then
      perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face','installing');
    end if;
    return jsonb_build_object('found',true,'changed',true,'status','sent');
  end if;
  v_result:=app.complete_biometric_command_before_install(p_serial,p_device_cmd_id,p_return_code,p_detail);
  if coalesce((v_result->>'changed')::boolean,false) and v_cmd.kind in ('set_validity','upsert_user') and v_cmd.validity_revision is not null then
    if v_result->>'status'='succeeded' then
      update public.biometric_device_enrollments set confirmed_valid_from=v_cmd.validity_start_date,confirmed_valid_until=v_cmd.validity_end_date,
        confirmed_validity_revision=v_cmd.validity_revision,validity_confirmed_at=clock_timestamp(),validity_last_error=null
        where id=v_cmd.device_enrollment_id and device_id=v_dev.id;
    else
      update public.biometric_device_enrollments set validity_last_error='The device did not confirm the access update.',validity_evaluated_at=null where id=v_cmd.device_enrollment_id;
    end if;
  end if;
  return v_result;
end $$;

create or replace function public.queue_validity_backfill(p_device_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_user record;
  v_count integer := 0;
begin
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner(v_dev.organization_id) then
    raise exception 'Only the owner can do this.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  if v_dev.push_dialect <> 'acc' then
    raise exception 'This device cannot enforce dates; it is in attendance mode.' using errcode = '22023';
  end if;

  for v_user in
    select distinct e.member_id from public.biometric_device_enrollments e
      where e.device_id=v_dev.id and e.enabled and e.is_present and e.member_id is not null
  loop
    v_count := v_count + app.queue_member_validity(v_user.member_id, v_dev.serial);
  end loop;
  return v_count;
end;
$$;

do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='app' and p.proname in('biometric_validity_supported','member_door_window_at','member_door_window','biometric_validity_text',
   'queue_member_validity','reconcile_biometric_validity','biometric_subscription_validity_sync','biometric_identity_validity_sync','biometric_command_identity_guard')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $permissions$;
revoke all on function public.reconcile_member_door_access(uuid,uuid) from public,anon;
grant execute on function public.reconcile_member_door_access(uuid,uuid) to authenticated;


-- ==================== 0138_guarded_biometric_removal.sql ====================
-- 0138: scoped removal proof and lifecycle isolation. Requires 0137.
-- Physical deletion stays gated until exact-firmware scope acceptance.
alter table public.biometric_devices add column if not exists scoped_removal_firmware text,
 add column if not exists scoped_removal_verified_at timestamptz,
 add column if not exists writes_quarantined_at timestamptz,add column if not exists writes_quarantine_reason text;
alter table public.biometric_device_enrollments add column if not exists disabled_reason text;
create table if not exists app.biometric_removal_checks(
 command_id uuid primary key references public.biometric_device_commands(id) on delete cascade,
 device_id uuid not null references public.biometric_devices(id) on delete cascade,
 target_pin text not null,before_ids text[] not null,expected_ids text[] not null,
 status text not null default 'awaiting_result' check(status in('awaiting_result','awaiting_read','verified','not_removed','mismatch','cancelled')),
 reported_success boolean,observed_read_id uuid references public.biometric_device_commands(id) on delete set null,
 created_at timestamptz not null default clock_timestamp(),checked_at timestamptz
);
alter table app.biometric_removal_checks enable row level security;
alter table app.biometric_removal_checks force row level security;
revoke all on app.biometric_removal_checks from public,anon,authenticated,service_role;
create index if not exists biometric_removal_pending_idx on app.biometric_removal_checks(device_id) where status in('awaiting_result','awaiting_read');
create or replace function app.biometric_removal_supported(p_device uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select exists(select 1 from public.biometric_devices where id=p_device and status='active'
  and scoped_removal_verified_at is not null and nullif(firmware,'') is not null and scoped_removal_firmware=firmware and writes_quarantined_at is null);
$$;

create or replace function app.biometric_write_inventory_before_removal(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists(select 1 from public.biometric_device_commands c join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
    where c.id=p_command and ((app.biometric_inventory_ready(e.device_id) and exists(
      select 1 from app.biometric_inventory_reads current_read where current_read.device_id=e.device_id
        and ((e.is_present and exists(select 1 from app.biometric_inventory_read_ids i
          where i.command_id=current_read.command_id and i.enrollment_id=e.enrollment_id))
          or (not e.is_present and c.kind in ('upsert_user','delete_user','delete_authorization')
            and not exists(select 1 from app.biometric_inventory_read_ids i
              where i.command_id=current_read.command_id and i.enrollment_id=e.enrollment_id))))) or exists(
      select 1 from app.biometric_inventory_reads r join public.biometric_device_commands previous on previous.id=r.invalidated_by
      where r.device_id=e.device_id and r.status='stale' and r.error_code='owned_user_write'
        and r.command_id=c.inventory_read_command_id and r.completed_at=c.inventory_verified_at
        and previous.device_enrollment_id=c.device_enrollment_id and previous.status='succeeded'
        and previous.completed_at>=now()-interval '2 minutes' and c.created_at<=previous.sent_at
        and ((previous.kind='upsert_user' and c.kind in ('authorize_user','enroll_face','enroll_fingerprint'))
          or (previous.kind='delete_user' and c.kind='delete_authorization')))));
$$;

create or replace function app.biometric_write_inventory_allowed(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select app.biometric_write_inventory_before_removal(p_command) and exists(
  select 1 from public.biometric_device_commands c join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
   join public.biometric_devices d on d.id=e.device_id where c.id=p_command and d.writes_quarantined_at is null
   and (c.kind not in('delete_user','delete_authorization') or app.biometric_removal_supported(d.id))
   and not exists(select 1 from app.biometric_removal_checks r where r.device_id=d.id and r.status in('awaiting_result','awaiting_read')));
$$;
create or replace function app.finish_biometric_inventory_before_removal(p_command uuid,p_return integer)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_read app.biometric_inventory_reads%rowtype; v_dev public.biometric_devices%rowtype;
  v_expected integer; v_count integer; v_completed timestamptz;
begin
  select d.* into v_dev from public.biometric_devices d join app.biometric_inventory_reads r on r.device_id=d.id
    where r.command_id=p_command for key share of d;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||v_dev.id::text,0));
  select * into v_read from app.biometric_inventory_reads where command_id=p_command for update;
  if not found or v_read.status<>'collecting' then return false; end if;
  v_expected:=case when v_dev.push_dialect='acc' and p_return>=0 then p_return
    when v_dev.push_dialect='tna' and p_return=0 then v_read.expected_count end;
  select count(*) into v_count from app.biometric_inventory_read_ids where command_id=p_command;
  if v_expected is null or v_expected>100000 or v_expected<>v_count
    or (v_dev.push_dialect='acc' and v_dev.reported_user_count_at>=v_read.started_at-interval '2 minutes'
      and v_dev.reported_user_count<>v_expected) then
    update app.biometric_inventory_reads set status='failed',received_count=v_count,
      expected_count=case when v_expected between 0 and 100000 then v_expected end,
      error_code='incomplete_or_count_mismatch' where command_id=p_command;
    return false;
  end if;
  -- Promote only the complete snapshot, in this same transaction. No partial read becomes authoritative.
  delete from public.biometric_device_users u where u.integration_id=v_dev.integration_id
    and u.organization_id=v_dev.organization_id and u.device_serial=v_dev.serial
    and not exists(select 1 from app.biometric_inventory_read_ids i where i.command_id=p_command and i.enrollment_id=u.enrollment_id);
  insert into public.biometric_device_users(organization_id,integration_id,device_serial,enrollment_id)
    select v_dev.organization_id,v_dev.integration_id,v_dev.serial,i.enrollment_id from app.biometric_inventory_read_ids i where i.command_id=p_command
    on conflict(integration_id,device_serial,enrollment_id) do update set confirmed_at=clock_timestamp();
  insert into public.biometric_enrollment_ids(organization_id,integration_id,enrollment_id,holder,source,origin_device_serial)
    select v_dev.organization_id,v_dev.integration_id,i.enrollment_id,'unassigned','synced',v_dev.serial
      from app.biometric_inventory_read_ids i where i.command_id=p_command on conflict(integration_id,enrollment_id) do nothing;
  -- Absence revokes stale ownership for writes/attendance. A later reappearance cannot silently reactivate it.
  update public.biometric_device_enrollments e set enabled=false,is_present=false,disabled_reason='missing',
    face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
    fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,card_status='none',card_enrolled_at=null
    where e.device_id=v_dev.id and e.is_present and not exists(select 1 from app.biometric_inventory_read_ids i
      where i.command_id=p_command and i.enrollment_id=e.enrollment_id);
  v_completed:=clock_timestamp();
  update app.biometric_inventory_reads set status='complete',received_count=v_count,expected_count=v_expected,
    completed_at=v_completed,error_code=null where command_id=p_command;
  update public.biometric_devices set users_synced_at=v_completed where id=v_dev.id;
  return true;
end $$;

create or replace function app.finish_biometric_inventory_read(p_command uuid,p_return integer)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
declare r record; v_ids text[];
begin
 if not app.finish_biometric_inventory_before_removal(p_command,p_return) then return false; end if;
 select coalesce(array_agg(enrollment_id order by enrollment_id),'{}') into v_ids from app.biometric_inventory_read_ids where command_id=p_command;
 for r in select c.* from app.biometric_removal_checks c join app.biometric_inventory_reads i on i.device_id=c.device_id
   where i.command_id=p_command and c.status in('awaiting_result','awaiting_read') for update of c
 loop
  if v_ids=r.expected_ids then
   update app.biometric_removal_checks set status='verified',observed_read_id=p_command,checked_at=clock_timestamp() where command_id=r.command_id;
   update public.biometric_device_commands set status='succeeded',completed_at=now(),result_detail='A complete read confirmed only the intended user was removed.' where id=r.command_id;
   update public.biometric_device_enrollments e set is_present=false,disabled_reason='removed',face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
    fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,card_status='none',card_enrolled_at=null,validity_confirmed_at=null,confirmed_validity_revision=0
    from public.biometric_device_commands c where c.id=r.command_id and e.id=c.device_enrollment_id and e.device_id=r.device_id;
  elsif v_ids=r.before_ids and not coalesce(r.reported_success,false) then
   update app.biometric_removal_checks set status='not_removed',observed_read_id=p_command,checked_at=clock_timestamp() where command_id=r.command_id;
   update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='The device still holds this user. Removal can retry after a fresh check.' where id=r.command_id and status in('queued','sent');
  else
   update app.biometric_removal_checks set status='mismatch',observed_read_id=p_command,checked_at=clock_timestamp() where command_id=r.command_id;
   update public.biometric_devices set writes_quarantined_at=clock_timestamp(),writes_quarantine_reason='The user list changed unexpectedly after removal. Review the device before sending more updates.' where id=r.device_id;
   update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='Removal could not be verified. Device updates are paused for review.' where id=r.command_id;
  end if;
 end loop;
 return true;
end $$;
create or replace function app.queue_archived_device_removals(p_device uuid)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare r record;
begin
 for r in select e.*,d.push_dialect from public.biometric_device_enrollments e
   join public.biometric_devices d on d.id=e.device_id join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
   where d.id=p_device and d.status='active' and m.deleted_at is not null and e.is_present and app.smart_access_active(e.organization_id)
     and not exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=e.id and c.kind='delete_user'
       and (c.status in('queued','sent') or (c.status in('failed','expired') and c.completed_at>now()-interval '5 minutes')))
     and (select count(*) from public.biometric_device_commands c where c.device_enrollment_id=e.id and c.kind='delete_user' and c.status in('failed','expired') and c.completed_at>now()-interval '1 day')<5
   order by e.id limit 100
 loop
  insert into public.biometric_device_commands(organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
   values(r.organization_id,r.integration_id,r.device_serial,r.id,'delete_user',r.enrollment_id,r.member_id,app.biometric_command_text_for(r.push_dialect,'delete_user',r.enrollment_id),auth.uid(),now()+interval '30 days') on conflict do nothing;
 end loop;
end $$;

create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_serial,0));

  -- A lost in-memory handback or missing installation acknowledgement needs a retry, not success.
  for v_stale in update public.biometric_device_commands c set status='failed',completed_at=now(),
      result_detail='The device did not confirm saving the face. Try enrolling again.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.kind='enroll_face' and c.status='sent'
      and c.handback_authorized_at<now()-interval '2 minutes' and c.handback_completed_at is null
    returning c.enrollment_id
  loop
    perform app.biometric_set_device_credential(v_dev.id,v_stale.enrollment_id,'face','failed');
  end loop;

  perform app.reconcile_biometric_validity(v_dev.id);
  perform app.queue_archived_device_removals(v_dev.id);

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e join public.members m on m.id=e.member_id
          and m.organization_id=e.organization_id
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id
          and (e.enabled or c.kind in ('delete_user','delete_authorization'))
          and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')));

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  if exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
    perform app.ensure_biometric_inventory_read(v_dev.id);
  end if;
  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
     and (kind<>'set_validity' or app.biometric_validity_supported(v_dev.id))
     and (kind not in('delete_user','delete_authorization') or app.biometric_removal_supported(v_dev.id))
     and (kind in('info','sync_users','query_user') or (v_dev.writes_quarantined_at is null and not exists(
       select 1 from app.biometric_removal_checks r where r.device_id=v_dev.id and r.status in('awaiting_result','awaiting_read'))))
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  -- Recompute the chosen write immediately, even if a trigger failed or this identity
  -- was evaluated recently. Offline queue text must never send an obsolete access window.
  if v_cmd.kind in ('upsert_user','set_validity') and v_dev.push_dialect='acc' then
    perform app.queue_member_validity(v_cmd.member_id,v_serial);
    select * into v_cmd from public.biometric_device_commands where id=v_cmd.id;
    if v_cmd.kind='set_validity' and exists(select 1 from public.biometric_device_enrollments e
      where e.id=v_cmd.device_enrollment_id and e.validity_confirmed_at is not null
        and e.confirmed_validity_revision=e.desired_validity_revision) then
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='These access dates are already confirmed.' where id=v_cmd.id;
      return null;
    end if;
  end if;
  -- A previously-created user must never be overwritten by a queued full-row creation.
  if v_cmd.kind='upsert_user' and exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and is_present) then
    update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This user already exists. Update access without replacing saved details.' where id=v_cmd.id;
    return null;
  end if;
  if v_cmd.kind not in ('info','sync_users','query_user') then
    -- A previously free reservation appearing in the fresh inventory is a collision, not ownership.
    if app.biometric_inventory_ready(v_dev.id) and exists(
      select 1 from public.biometric_device_enrollments e join app.biometric_inventory_reads r on r.device_id=e.device_id
      join app.biometric_inventory_read_ids i on i.command_id=r.command_id and i.enrollment_id=e.enrollment_id
      where e.id=v_cmd.device_enrollment_id and not e.is_present) then
      update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This device ID now exists. Confirm who it belongs to before trying again.' where id=v_cmd.id;
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='Device ID ownership needs confirmation.'
        where device_enrollment_id=v_cmd.device_enrollment_id and status='queued';
      if not exists(select 1 from public.biometric_device_commands where device_enrollment_id=v_cmd.device_enrollment_id
          and kind not in ('info','sync_users','query_user') and attempts>0) then
        delete from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and source='allocated' and not is_present;
      end if;
      return null;
    end if;
    if not app.biometric_write_inventory_allowed(v_cmd.id) then
      perform app.ensure_biometric_inventory_read(v_dev.id);
      select * into v_cmd from public.biometric_device_commands
        where device_serial=v_serial and organization_id=v_dev.organization_id and status='queued' and kind in ('info','sync_users')
        order by created_at,device_cmd_id limit 1 for update skip locked;
      if not found then return null; end if;
    elsif app.biometric_inventory_ready(v_dev.id) then
      update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
        from app.biometric_inventory_reads r where c.id=v_cmd.id and r.device_id=v_dev.id;
      if v_cmd.kind in ('upsert_user','delete_user') then
        update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
          from app.biometric_inventory_reads r where c.device_enrollment_id=v_cmd.device_enrollment_id and c.status='queued'
            and r.device_id=v_dev.id and c.kind in ('authorize_user','enroll_face','enroll_fingerprint','delete_authorization');
      end if;
    end if;
  end if;

  if v_cmd.kind in('delete_user','delete_authorization') and v_cmd.command_text is distinct from app.biometric_command_text_for(v_dev.push_dialect,v_cmd.kind,v_cmd.enrollment_id) then
    update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='The scoped removal command needs review.' where id=v_cmd.id;
    return null;
  end if;
  if v_cmd.kind='delete_user' then
    if not exists(select 1 from app.biometric_inventory_reads r join app.biometric_inventory_read_ids i on i.command_id=r.command_id
      where r.device_id=v_dev.id and i.enrollment_id=v_cmd.enrollment_id) then
      update public.biometric_device_commands set status='succeeded',completed_at=now(),result_detail='The device already has no such user.' where id=v_cmd.id;
      update public.biometric_device_enrollments set is_present=false,disabled_reason='removed',face_status='none',face_enrolled_at=null,
        fingerprint_status='none',fingerprint_enrolled_at=null,card_status='none',card_enrolled_at=null,validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_cmd.device_enrollment_id;
      return null;
    end if;
    insert into app.biometric_removal_checks(command_id,device_id,target_pin,before_ids,expected_ids)
      select v_cmd.id,v_dev.id,v_cmd.enrollment_id,array_agg(i.enrollment_id order by i.enrollment_id),
        coalesce(array_agg(i.enrollment_id order by i.enrollment_id) filter(where i.enrollment_id<>v_cmd.enrollment_id),'{}')
        from app.biometric_inventory_reads r join app.biometric_inventory_read_ids i on i.command_id=r.command_id where r.device_id=v_dev.id
      on conflict(command_id) do update set before_ids=excluded.before_ids,expected_ids=excluded.expected_ids,status='awaiting_result',reported_success=null,checked_at=null;
  end if;
  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if v_cmd.kind='sync_users' then perform app.begin_biometric_inventory_read(v_cmd.id); end if;
  if v_cmd.kind='delete_user' then perform app.invalidate_biometric_inventory(v_dev.id); end if;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

create or replace function public.complete_biometric_command(p_serial text,p_device_cmd_id bigint,p_return_code integer,p_detail text default null)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype; v_dev public.biometric_devices%rowtype; v_result jsonb;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,'')));
  if not found then return jsonb_build_object('found',false); end if;
  -- A relay installation ID is globally allocated, never inferred from a PIN or a timestamp.
  if p_device_cmd_id between 2000000000 and 2147483646 then
    select * into v_cmd from public.biometric_device_commands where handback_device_cmd_id=p_device_cmd_id
      and device_serial=v_dev.serial and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id for update;
    if not found then return jsonb_build_object('found',false); end if;
    if v_cmd.status<>'sent' or v_cmd.handback_completed_at is not null then
      return jsonb_build_object('found',true,'changed',false,'status',v_cmd.status);
    end if;
    if not public.validate_biometric_handback(p_serial,p_device_cmd_id) then
      update public.biometric_device_commands set status='failed',completed_at=now(),
        result_detail='Face installation could not be confirmed. Try enrolling again.' where id=v_cmd.id;
      -- A disabled identity must not regain credential state after unlink or replacement.
      if exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and enabled) then
        perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face','failed');
      end if;
      return jsonb_build_object('found',true,'changed',true,'status','failed');
    end if;
    update public.biometric_device_commands set handback_completed_at=clock_timestamp(),handback_result_code=p_return_code,
      status=case when p_return_code=0 then 'succeeded' else 'failed' end,completed_at=now(),
      result_detail=case when p_return_code=0 then 'The device confirmed the face was saved.' else 'The device did not save the face. Try enrolling again.' end
      where id=v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face',case when p_return_code=0 then 'enrolled' else 'failed' end,p_return_code=0);
    return jsonb_build_object('found',true,'changed',true,'status',case when p_return_code=0 then 'succeeded' else 'failed' end);
  end if;
  select * into v_cmd from public.biometric_device_commands where device_serial=v_dev.serial
    and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id and device_cmd_id=p_device_cmd_id for update;
  if found and v_dev.push_dialect='acc' and v_cmd.kind='enroll_face' and v_cmd.status='sent' and p_return_code=0 then
    update public.biometric_device_commands set capture_completed_at=clock_timestamp(),result_code=0,
      result_detail='Face captured. Waiting for the device to confirm it is saved.' where id=v_cmd.id;
    if v_cmd.handback_authorized_at is not null then
      perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,'face','installing');
    end if;
    return jsonb_build_object('found',true,'changed',true,'status','sent');
  end if;
  v_result:=app.complete_biometric_command_before_install(p_serial,p_device_cmd_id,p_return_code,p_detail);
  if coalesce((v_result->>'changed')::boolean,false) and v_cmd.kind in ('set_validity','upsert_user') and v_cmd.validity_revision is not null then
    if v_result->>'status'='succeeded' then
      update public.biometric_device_enrollments set confirmed_valid_from=v_cmd.validity_start_date,confirmed_valid_until=v_cmd.validity_end_date,
        confirmed_validity_revision=v_cmd.validity_revision,validity_confirmed_at=clock_timestamp(),validity_last_error=null
        where id=v_cmd.device_enrollment_id and device_id=v_dev.id;
    else
      update public.biometric_device_enrollments set validity_last_error='The device did not confirm the access update.',validity_evaluated_at=null where id=v_cmd.device_enrollment_id;
    end if;
  end if;
  if coalesce((v_result->>'changed')::boolean,false) and v_cmd.kind='delete_user' then
    update app.biometric_removal_checks set status='awaiting_read',reported_success=(p_return_code=0) where command_id=v_cmd.id;
    perform app.invalidate_biometric_inventory(v_dev.id);
    perform app.ensure_biometric_inventory_read(v_dev.id);
  end if;
  return v_result;
end $$;

create or replace function public.prepare_biometric_handback(p_serial text,p_pin text)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then return null; end if;
  select q.* into v_cmd from public.biometric_device_commands q
    join public.biometric_devices d on d.serial=q.device_serial and d.organization_id=q.organization_id and d.integration_id=q.integration_id
    join public.biometric_device_enrollments e on e.id=q.device_enrollment_id and e.device_id=d.id
      and e.member_id=q.member_id and e.enrollment_id=q.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and q.kind='enroll_face' and q.enrollment_id=p_pin and q.status='sent'
      and q.sent_at>=clock_timestamp()-interval '10 minutes' and q.handback_authorized_at is null
    order by q.sent_at desc limit 1 for update of q;
  if not found then return null; end if;
  update public.biometric_device_commands set handback_authorized_at=clock_timestamp(),
    handback_device_cmd_id=nextval('app.biometric_handback_command_ids'),
    result_detail='Face captured. Waiting for the device to confirm it is saved.'
    where id=v_cmd.id returning * into v_cmd;
  perform app.biometric_set_device_credential((select id from biometric_devices where serial=v_cmd.device_serial),v_cmd.enrollment_id,'face','installing');
  return jsonb_build_object('command_id',v_cmd.id,'device_cmd_id',v_cmd.handback_device_cmd_id);
end $$;

create or replace function public.validate_biometric_handback(p_serial text,p_device_cmd_id bigint)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  return exists(select 1 from public.biometric_device_commands c
    join public.biometric_devices d on d.serial=c.device_serial and d.integration_id=c.integration_id and d.organization_id=c.organization_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id and e.device_id=d.id
      and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and c.kind='enroll_face' and c.status='sent' and c.handback_device_cmd_id=p_device_cmd_id
      and c.handback_authorized_at>=clock_timestamp()-interval '2 minutes'
      and c.sent_at>=clock_timestamp()-interval '10 minutes');
end $$;

create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_device_enrollments%rowtype;
  v_preferred_source text;
  v_number bigint;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if p_kind not in('info','sync_users','query_user') and v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused for review. Contact MyFitDesk support.' using errcode='22023';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind in ('upsert_user','enroll_face','enroll_fingerprint') and not app.biometric_inventory_ready(v_dev.id) then
    raise exception 'MyFitDesk is reading the complete user list on this device. Try again in a minute.' using errcode='55000';
  end if;
  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    return app.ensure_biometric_inventory_read(v_dev.id);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- Ownership is local to this device; a preferred gym ID is only a starting number.
    perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
    select * into v_ledger from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
    if found then
      if exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=v_ledger.id
        and c.kind in('delete_user','delete_authorization') and c.status in('queued','sent'))
        or exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
        raise exception 'Device removal is still finishing. Wait for confirmation before enrolling again.' using errcode='22023';
      end if;
      if not v_ledger.is_present and v_ledger.disabled_reason in('removed','missing') and v_dev.branch_id=v_member.branch_id
        and not exists(select 1 from public.biometric_device_users where device_serial=v_serial and integration_id=v_dev.integration_id and enrollment_id=v_ledger.enrollment_id) then
        update public.biometric_device_enrollments set enabled=true,source='allocated',disabled_reason=null,
          validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_ledger.id returning * into v_ledger;
      end if;
      if not v_ledger.enabled then
        raise exception 'Link this member to this device again before enrolling.' using errcode='22023';
      end if;
      v_enrollment:=v_ledger.enrollment_id;
    else
      -- A known gym ID never bypasses reading a different device first.
      if v_dev.users_synced_at is null or v_dev.users_synced_at<now()-interval '12 hours'
        or exists(select 1 from public.biometric_device_commands c where c.integration_id=v_dev.integration_id
          and c.device_serial=v_serial and c.kind='sync_users' and c.status in ('queued','sent')) then
        raise exception 'MyFitDesk is reading the users on this device. Try again in a minute.' using errcode='55000';
      end if;
      select e.essl_enrollment_id,l.source into v_enrollment,v_preferred_source
        from public.member_biometric_enrollments e join public.biometric_enrollment_ids l
          on l.integration_id=e.integration_id and l.enrollment_id=e.essl_enrollment_id
        where e.integration_id=v_dev.integration_id and e.member_id=p_member_id;
      if v_enrollment is null then
        v_enrollment:=(public.allocate_biometric_enrollment(p_member_id,p_device_id)->>'enrollment_id');
        v_preferred_source:='allocated';
      end if;
      if v_preferred_source<>'allocated' then
        raise exception 'Link the member to their ID on this device before enrolling.' using errcode='22023';
      end if;
      if exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
          and u.device_serial=v_serial and u.enrollment_id=v_enrollment)
        or exists(select 1 from public.biometric_device_enrollments e where e.device_id=v_dev.id and e.enrollment_id=v_enrollment) then
        -- The preferred number belongs to somebody on this device. Reserve a different free PIN.
        with taken as (
          select u.enrollment_id as pin from public.biometric_device_users u
            where u.integration_id=v_dev.integration_id and u.device_serial=v_serial
          union select e.enrollment_id from public.biometric_device_enrollments e where e.device_id=v_dev.id
        ), candidates as (
          select 1::bigint n union select pin::bigint+1 from taken where pin ~ '^[0-9]{1,9}$'
        ) select min(n) into v_number from candidates where n between 1 and 999999999
            and not exists(select 1 from taken where pin=n::text);
        if v_number is null then raise exception 'No free device IDs are left.' using errcode='53400'; end if;
        v_enrollment:=v_number::text;
      end if;
      insert into public.biometric_device_enrollments
        (device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,source,confirmed_by)
        values(v_dev.id,v_serial,v_dev.organization_id,v_dev.integration_id,v_enrollment,p_member_id,'allocated',auth.uid())
        returning * into v_ledger;
    end if;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    if p_kind = 'upsert_user' then
      v_text := app.biometric_upsert_text(v_dev.push_dialect, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id);
    else
      v_text := app.biometric_command_text_for(
        v_dev.push_dialect, p_kind, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);
    end if;

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not v_ledger.is_present
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_upsert_text(v_dev.push_dialect, v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;


create or replace function app.biometric_device_identity_lifecycle()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
 if tg_op='DELETE' or new.serial is distinct from old.serial or new.branch_id is distinct from old.branch_id
   or new.status is distinct from old.status or new.organization_id is distinct from old.organization_id or new.integration_id is distinct from old.integration_id then
  if tg_op='UPDATE' and (new.organization_id is distinct from old.organization_id or new.integration_id is distinct from old.integration_id)
    and exists(select 1 from public.biometric_device_enrollments where device_id=old.id) then
    raise exception 'Unlink the old registration before assigning this device to another gym.' using errcode='22023';
  end if;
  update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The device registration changed.'
    where organization_id=old.organization_id and integration_id=old.integration_id and device_serial=old.serial and status in('queued','sent');
  update app.biometric_removal_checks set status='cancelled',checked_at=clock_timestamp() where device_id=old.id and status in('awaiting_result','awaiting_read');
  delete from public.biometric_device_users where organization_id=old.organization_id and integration_id=old.integration_id and device_serial=old.serial;
  if tg_op='UPDATE' then
    update public.biometric_device_enrollments set enabled=false,disabled_reason='device_registration_changed',is_present=false,
      face_status='none',face_enrolled_at=null,face_retry_failed_at=null,fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,
      card_status='none',card_enrolled_at=null,validity_confirmed_at=null,confirmed_validity_revision=0 where device_id=old.id;
    new.validity_update_verified_at:=null;new.validity_update_firmware:=null;
    new.scoped_removal_verified_at:=null;new.scoped_removal_firmware:=null;
  end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
drop trigger if exists biometric_device_identity_lifecycle on public.biometric_devices;
create trigger biometric_device_identity_lifecycle before delete or update of serial,branch_id,status,organization_id,integration_id on public.biometric_devices
 for each row execute function app.biometric_device_identity_lifecycle();
create or replace function app.reset_biometric_inventory_registration()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
 if new.serial is distinct from old.serial or new.status is distinct from old.status or new.branch_id is distinct from old.branch_id
   or new.organization_id is distinct from old.organization_id or new.integration_id is distinct from old.integration_id then
  perform pg_advisory_xact_lock(hashtextextended('essl-inventory:'||old.id::text,0));
  delete from app.biometric_inventory_reads where device_id=old.id;
  new.users_synced_at:=null;new.reported_user_count_at:=null;
 end if;
 return new;
end $$;
drop trigger if exists reset_biometric_inventory_registration on public.biometric_devices;
create trigger reset_biometric_inventory_registration before update of serial,status,branch_id,organization_id,integration_id on public.biometric_devices
 for each row execute function app.reset_biometric_inventory_registration();
create or replace function app.biometric_member_branch_sync()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
declare e record;
begin
 if new.branch_id is not distinct from old.branch_id then return null; end if;
 for e in select i.*,d.push_dialect from public.biometric_device_enrollments i join public.biometric_devices d on d.id=i.device_id
    where i.member_id=new.id and i.organization_id=new.organization_id and d.status='active' and d.branch_id is distinct from new.branch_id and i.enabled
 loop
  update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member moved to another branch.'
    where device_enrollment_id=e.id and status in('queued','sent');
  update public.biometric_device_enrollments set enabled=false,disabled_reason='member_branch_changed' where id=e.id;
  if e.is_present and e.push_dialect='acc' then
   insert into public.biometric_device_commands(organization_id,integration_id,device_serial,device_enrollment_id,kind,enrollment_id,member_id,command_text,requested_by,expires_at)
    values(e.organization_id,e.integration_id,e.device_serial,e.id,'delete_authorization',e.enrollment_id,new.id,
      app.biometric_command_text_for('acc','delete_authorization',e.enrollment_id),auth.uid(),now()+interval '30 days') on conflict do nothing;
  end if;
 end loop;
 return null;
end $$;
drop trigger if exists biometric_member_branch_sync on public.members;
create trigger biometric_member_branch_sync after update of branch_id on public.members for each row execute function app.biometric_member_branch_sync();

create or replace function app.biometric_unlink_device_identities()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  update public.biometric_device_enrollments set enabled=false,disabled_reason='unlinked'
   where integration_id=old.integration_id and member_id=old.member_id;
  update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The member was unlinked.'
   where integration_id=old.integration_id and member_id=old.member_id and status='queued'
     and kind not in ('delete_user','delete_authorization');
  return null;
end $$;

create or replace function app.biometric_unlink_staff_device_identities()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  update public.biometric_device_enrollments set enabled=false,disabled_reason='unlinked'
    where integration_id=old.integration_id and staff_membership_id=old.staff_membership_id;
  return null;
end $$;
do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='app' and p.proname in('biometric_removal_supported','biometric_write_inventory_before_removal','biometric_write_inventory_allowed',
   'finish_biometric_inventory_before_removal','finish_biometric_inventory_read','queue_archived_device_removals','biometric_device_identity_lifecycle',
   'reset_biometric_inventory_registration','biometric_member_branch_sync','biometric_unlink_device_identities','biometric_unlink_staff_device_identities')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $permissions$;


-- ==================== 0139_ac_remote_fingerprint_enrollment.sql ====================
-- 0139: AC Push remote fingerprint capture and acknowledged template installation.
-- Requires 0138. The template remains in the relay desk memory only; no database template storage.
-- The existing face-only RPC is retained for rolling deployments.

create or replace function app.biometric_command_text_for(
  p_dialect text,
  p_kind text,
  p_enrollment_id text,
  p_name text default null,
  p_finger_id integer default 0
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, app, pg_temp
as $$
begin
  if coalesce(p_dialect, 'tna') <> 'acc' then
    return app.biometric_command_text(p_kind, p_enrollment_id, p_name, p_finger_id);
  end if;

  if p_kind = 'info' then
    return 'INFO';
  end if;
  if p_kind = 'sync_users' then
    -- Read-only. The rows arrive on /iclock/querydata; the command's Return is how many there are.
    return 'DATA QUERY tablename=user,fielddesc=*,filter=*';
  end if;
  if p_enrollment_id is null or p_enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'Invalid enrollment ID' using errcode = '22023';
  end if;
  if p_kind = 'query_user' then
    return 'DATA QUERY tablename=user,fielddesc=*,filter=Pin=' || p_enrollment_id;
  elsif p_kind = 'upsert_user' then
    -- Group 1 is what ties a person to the door rules (group 0 is refused, event 48). No end date
    -- (0 = none). Only ever queued for IDs MyFitDesk allocated itself.
    return 'DATA UPDATE user CardNo=' || E'\tPin=' || p_enrollment_id
      || E'\tPassword=\tGroup=1\tStartTime=0\tEndTime=0\tName=' || app.biometric_safe_name(p_name)
      || E'\tPrivilege=0';
  elsif p_kind = 'authorize_user' then
    -- Time zone 1 and door 1: the one door of this hardware. Without this row a recognised face is refused.
    return 'DATA UPDATE userauthorize Pin=' || p_enrollment_id || E'\tAuthorizeTimezoneId=1\tAuthorizeDoorId=1';
  elsif p_kind = 'delete_user' then
    return 'DATA DELETE user Pin=' || p_enrollment_id;
  elsif p_kind = 'delete_authorization' then
    return 'DATA DELETE userauthorize Pin=' || p_enrollment_id;
  elsif p_kind = 'enroll_face' then
    return 'ENROLL_BIO TYPE=9' || E'\tNO=0\tPIN=' || p_enrollment_id || E'\tRETRY=3\tOVERWRITE=1';
  elsif p_kind = 'enroll_fingerprint' then
    if p_finger_id not between 0 and 9 then raise exception 'Invalid finger number' using errcode='22023'; end if;
    return 'ENROLL_BIO TYPE=1' || E'\tNO=' || p_finger_id || E'\tPIN=' || p_enrollment_id || E'\tRETRY=3\tOVERWRITE=1';
  end if;
  raise exception 'Unsupported command' using errcode = '22023';
end;
$$;

create or replace function public.claim_next_biometric_command(p_serial text)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_stale record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found or v_dev.status <> 'active' or not app.smart_access_active(v_dev.organization_id) then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_serial,0));

  -- A lost in-memory handback or missing installation acknowledgement needs a retry, not success.
  for v_stale in update public.biometric_device_commands c set status='failed',completed_at=now(),
      result_detail=case when c.kind='enroll_face' then 'The device did not confirm saving the face. Try enrolling again.' else 'The device did not confirm saving the fingerprint. Try enrolling again.' end
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.kind in ('enroll_face','enroll_fingerprint') and c.status='sent'
      and c.handback_authorized_at<now()-interval '2 minutes' and c.handback_completed_at is null
    returning c.enrollment_id,c.kind
  loop
    perform app.biometric_set_device_credential(v_dev.id,v_stale.enrollment_id,app.biometric_credential_of(v_stale.kind),'failed');
  end loop;

  perform app.reconcile_biometric_validity(v_dev.id);
  perform app.queue_archived_device_removals(v_dev.id);

  -- A device unlink, a disabled/unlinked identity, or an archived member cannot leave stale writes.
  update public.biometric_device_commands c set status='cancelled',completed_at=now(),
    result_detail='The device identity is no longer authorized.'
    where c.device_serial=v_serial and c.organization_id=v_dev.organization_id and c.status in ('queued','sent')
      and c.kind not in ('info','sync_users') and not exists(
        select 1 from public.biometric_device_enrollments e join public.members m on m.id=e.member_id
          and m.organization_id=e.organization_id
        where e.id=c.device_enrollment_id and e.device_id=v_dev.id and e.integration_id=c.integration_id
          and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id
          and (e.enabled or c.kind in ('delete_user','delete_authorization'))
          and (m.deleted_at is null or c.kind in ('delete_user','delete_authorization')));

  -- A delete, or a change of dates, must not quietly lapse: ask again rather than expire it.
  -- (If a newer update is already waiting, the old one is simply dropped.)
  update public.biometric_device_commands c
     set status = 'cancelled', completed_at = now(), result_detail = 'A newer update replaced it.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind = 'set_validity' and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes'
     and exists (select 1 from public.biometric_device_commands n
                  where n.integration_id = c.integration_id and n.device_serial = c.device_serial
                    and n.enrollment_id is not distinct from c.enrollment_id
                    and n.kind = 'set_validity' and n.status = 'queued');
  update public.biometric_device_commands c
     set status = 'queued', sent_at = null, result_detail = 'The device did not answer; trying again.'
   where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
     and c.kind in ('delete_user', 'set_validity') and c.status = 'sent'
     and c.sent_at < now() - interval '2 minutes' and c.attempts < 5;

  for v_stale in
    update public.biometric_device_commands c
       set status = 'expired', completed_at = now(),
           result_detail = case when c.status = 'sent' then 'The device did not answer in time.' else 'Expired before the device picked it up.' end
     where c.device_serial = v_serial and c.organization_id = v_dev.organization_id
       and ((c.status = 'queued' and c.expires_at < now())
         or (c.status = 'sent' and c.sent_at < now() - (case when c.kind in ('enroll_face', 'enroll_fingerprint')
                                                          then interval '10 minutes' else interval '2 minutes' end)))
    returning c.integration_id, c.enrollment_id, c.kind, c.sent_at
  loop
    if app.biometric_credential_of(v_stale.kind) is not null then
      if v_stale.sent_at is not null then
        perform app.biometric_set_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind), 'failed');
      else
        perform app.biometric_revert_device_credential(v_dev.id, v_stale.enrollment_id,
          app.biometric_credential_of(v_stale.kind));
      end if;
    end if;
  end loop;

  if exists (select 1 from public.biometric_device_commands
              where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'sent') then
    return null;
  end if;

  if exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
    perform app.ensure_biometric_inventory_read(v_dev.id);
  end if;
  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and status = 'queued'
     and (kind<>'set_validity' or app.biometric_validity_supported(v_dev.id))
     and (kind not in('delete_user','delete_authorization') or app.biometric_removal_supported(v_dev.id))
     and (kind in('info','sync_users','query_user') or (v_dev.writes_quarantined_at is null and not exists(
       select 1 from app.biometric_removal_checks r where r.device_id=v_dev.id and r.status in('awaiting_result','awaiting_read'))))
   order by created_at, device_cmd_id
   limit 1
   for update skip locked;
  if not found then
    return null;
  end if;

  -- Recompute the chosen write immediately, even if a trigger failed or this identity
  -- was evaluated recently. Offline queue text must never send an obsolete access window.
  if v_cmd.kind in ('upsert_user','set_validity') and v_dev.push_dialect='acc' then
    perform app.queue_member_validity(v_cmd.member_id,v_serial);
    select * into v_cmd from public.biometric_device_commands where id=v_cmd.id;
    if v_cmd.kind='set_validity' and exists(select 1 from public.biometric_device_enrollments e
      where e.id=v_cmd.device_enrollment_id and e.validity_confirmed_at is not null
        and e.confirmed_validity_revision=e.desired_validity_revision) then
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='These access dates are already confirmed.' where id=v_cmd.id;
      return null;
    end if;
  end if;
  -- A previously-created user must never be overwritten by a queued full-row creation.
  if v_cmd.kind='upsert_user' and exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and is_present) then
    update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This user already exists. Update access without replacing saved details.' where id=v_cmd.id;
    return null;
  end if;
  if v_cmd.kind not in ('info','sync_users','query_user') then
    -- A previously free reservation appearing in the fresh inventory is a collision, not ownership.
    if app.biometric_inventory_ready(v_dev.id) and exists(
      select 1 from public.biometric_device_enrollments e join app.biometric_inventory_reads r on r.device_id=e.device_id
      join app.biometric_inventory_read_ids i on i.command_id=r.command_id and i.enrollment_id=e.enrollment_id
      where e.id=v_cmd.device_enrollment_id and not e.is_present) then
      update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='This device ID now exists. Confirm who it belongs to before trying again.' where id=v_cmd.id;
      update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='Device ID ownership needs confirmation.'
        where device_enrollment_id=v_cmd.device_enrollment_id and status='queued';
      if not exists(select 1 from public.biometric_device_commands where device_enrollment_id=v_cmd.device_enrollment_id
          and kind not in ('info','sync_users','query_user') and attempts>0) then
        delete from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and source='allocated' and not is_present;
      end if;
      return null;
    end if;
    if not app.biometric_write_inventory_allowed(v_cmd.id) then
      perform app.ensure_biometric_inventory_read(v_dev.id);
      select * into v_cmd from public.biometric_device_commands
        where device_serial=v_serial and organization_id=v_dev.organization_id and status='queued' and kind in ('info','sync_users')
        order by created_at,device_cmd_id limit 1 for update skip locked;
      if not found then return null; end if;
    elsif app.biometric_inventory_ready(v_dev.id) then
      update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
        from app.biometric_inventory_reads r where c.id=v_cmd.id and r.device_id=v_dev.id;
      if v_cmd.kind in ('upsert_user','delete_user') then
        update public.biometric_device_commands c set inventory_verified_at=r.completed_at,inventory_read_command_id=r.command_id
          from app.biometric_inventory_reads r where c.device_enrollment_id=v_cmd.device_enrollment_id and c.status='queued'
            and r.device_id=v_dev.id and c.kind in ('authorize_user','enroll_face','enroll_fingerprint','delete_authorization');
      end if;
    end if;
  end if;

  if v_cmd.kind in('delete_user','delete_authorization') and v_cmd.command_text is distinct from app.biometric_command_text_for(v_dev.push_dialect,v_cmd.kind,v_cmd.enrollment_id) then
    update public.biometric_device_commands set status='failed',completed_at=now(),result_detail='The scoped removal command needs review.' where id=v_cmd.id;
    return null;
  end if;
  if v_cmd.kind='delete_user' then
    if not exists(select 1 from app.biometric_inventory_reads r join app.biometric_inventory_read_ids i on i.command_id=r.command_id
      where r.device_id=v_dev.id and i.enrollment_id=v_cmd.enrollment_id) then
      update public.biometric_device_commands set status='succeeded',completed_at=now(),result_detail='The device already has no such user.' where id=v_cmd.id;
      update public.biometric_device_enrollments set is_present=false,disabled_reason='removed',face_status='none',face_enrolled_at=null,
        fingerprint_status='none',fingerprint_enrolled_at=null,card_status='none',card_enrolled_at=null,validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_cmd.device_enrollment_id;
      return null;
    end if;
    insert into app.biometric_removal_checks(command_id,device_id,target_pin,before_ids,expected_ids)
      select v_cmd.id,v_dev.id,v_cmd.enrollment_id,array_agg(i.enrollment_id order by i.enrollment_id),
        coalesce(array_agg(i.enrollment_id order by i.enrollment_id) filter(where i.enrollment_id<>v_cmd.enrollment_id),'{}')
        from app.biometric_inventory_reads r join app.biometric_inventory_read_ids i on i.command_id=r.command_id where r.device_id=v_dev.id
      on conflict(command_id) do update set before_ids=excluded.before_ids,expected_ids=excluded.expected_ids,status='awaiting_result',reported_success=null,checked_at=null;
  end if;
  update public.biometric_device_commands
     set status = 'sent', sent_at = now(), attempts = attempts + 1
   where id = v_cmd.id;
  if v_cmd.kind='sync_users' then perform app.begin_biometric_inventory_read(v_cmd.id); end if;
  if v_cmd.kind='delete_user' then perform app.invalidate_biometric_inventory(v_dev.id); end if;
  if app.biometric_credential_of(v_cmd.kind) is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id,
      app.biometric_credential_of(v_cmd.kind), 'awaiting_device');
  end if;

  return jsonb_build_object('id', v_cmd.id, 'device_cmd_id', v_cmd.device_cmd_id, 'command', v_cmd.command_text);
end;
$$;

create or replace function public.validate_biometric_handback(p_serial text,p_device_cmd_id bigint)
returns boolean language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  return exists(select 1 from public.biometric_device_commands c
    join public.biometric_devices d on d.serial=c.device_serial and d.integration_id=c.integration_id and d.organization_id=c.organization_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id and e.device_id=d.id
      and e.member_id=c.member_id and e.enrollment_id=c.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and c.kind in ('enroll_face','enroll_fingerprint') and c.status='sent' and c.handback_device_cmd_id=p_device_cmd_id
      and c.handback_authorized_at>=clock_timestamp()-interval '2 minutes'
      and c.sent_at>=clock_timestamp()-interval '10 minutes');
end $$;

create or replace function public.complete_biometric_command(p_serial text,p_device_cmd_id bigint,p_return_code integer,p_detail text default null)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype; v_dev public.biometric_devices%rowtype; v_result jsonb;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  select * into v_dev from public.biometric_devices where serial=upper(btrim(coalesce(p_serial,'')));
  if not found then return jsonb_build_object('found',false); end if;
  -- A relay installation ID is globally allocated, never inferred from a PIN or a timestamp.
  if p_device_cmd_id between 2000000000 and 2147483646 then
    select * into v_cmd from public.biometric_device_commands where handback_device_cmd_id=p_device_cmd_id
      and device_serial=v_dev.serial and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id for update;
    if not found then return jsonb_build_object('found',false); end if;
    if v_cmd.status<>'sent' or v_cmd.handback_completed_at is not null then
      return jsonb_build_object('found',true,'changed',false,'status',v_cmd.status);
    end if;
    if not public.validate_biometric_handback(p_serial,p_device_cmd_id) then
      update public.biometric_device_commands set status='failed',completed_at=now(),
        result_detail=case when v_cmd.kind='enroll_face' then 'Face installation could not be confirmed. Try enrolling again.' else 'Fingerprint installation could not be confirmed. Try enrolling again.' end where id=v_cmd.id;
      -- A disabled identity must not regain credential state after unlink or replacement.
      if exists(select 1 from public.biometric_device_enrollments where id=v_cmd.device_enrollment_id and enabled) then
        perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,app.biometric_credential_of(v_cmd.kind),'failed');
      end if;
      return jsonb_build_object('found',true,'changed',true,'status','failed');
    end if;
    update public.biometric_device_commands set handback_completed_at=clock_timestamp(),handback_result_code=p_return_code,
      status=case when p_return_code=0 then 'succeeded' else 'failed' end,completed_at=now(),
      result_detail=case when p_return_code=0 then 'The device confirmed the credential was saved.' else 'The device did not save the credential. Try enrolling again.' end
      where id=v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,app.biometric_credential_of(v_cmd.kind),case when p_return_code=0 then 'enrolled' else 'failed' end,p_return_code=0);
    return jsonb_build_object('found',true,'changed',true,'status',case when p_return_code=0 then 'succeeded' else 'failed' end);
  end if;
  select * into v_cmd from public.biometric_device_commands where device_serial=v_dev.serial
    and integration_id=v_dev.integration_id and organization_id=v_dev.organization_id and device_cmd_id=p_device_cmd_id for update;
  if found and v_dev.push_dialect='acc' and v_cmd.kind in ('enroll_face','enroll_fingerprint') and v_cmd.status='sent' and p_return_code=0 then
    update public.biometric_device_commands set capture_completed_at=clock_timestamp(),result_code=0,
      result_detail=case when v_cmd.kind='enroll_face' then 'Face captured. Waiting for the device to confirm it is saved.' else 'Fingerprint captured. Waiting for the device to confirm it is saved.' end where id=v_cmd.id;
    if v_cmd.handback_authorized_at is not null then
      perform app.biometric_set_device_credential(v_dev.id,v_cmd.enrollment_id,app.biometric_credential_of(v_cmd.kind),'installing');
    end if;
    return jsonb_build_object('found',true,'changed',true,'status','sent');
  end if;
  v_result:=app.complete_biometric_command_before_install(p_serial,p_device_cmd_id,p_return_code,p_detail);
  if coalesce((v_result->>'changed')::boolean,false) and v_cmd.kind in ('set_validity','upsert_user') and v_cmd.validity_revision is not null then
    if v_result->>'status'='succeeded' then
      update public.biometric_device_enrollments set confirmed_valid_from=v_cmd.validity_start_date,confirmed_valid_until=v_cmd.validity_end_date,
        confirmed_validity_revision=v_cmd.validity_revision,validity_confirmed_at=clock_timestamp(),validity_last_error=null
        where id=v_cmd.device_enrollment_id and device_id=v_dev.id;
    else
      update public.biometric_device_enrollments set validity_last_error='The device did not confirm the access update.',validity_evaluated_at=null where id=v_cmd.device_enrollment_id;
    end if;
  end if;
  if coalesce((v_result->>'changed')::boolean,false) and v_cmd.kind='delete_user' then
    update app.biometric_removal_checks set status='awaiting_read',reported_success=(p_return_code=0) where command_id=v_cmd.id;
    perform app.invalidate_biometric_inventory(v_dev.id);
    perform app.ensure_biometric_inventory_read(v_dev.id);
  end if;
  return v_result;
end $$;

create or replace function public.prepare_biometric_handback_for_type(p_serial text,p_pin text,p_bio_type integer,p_no integer)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare v_cmd public.biometric_device_commands%rowtype;
begin
  if not app.is_service_role() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_pin is null or p_pin !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' or p_bio_type is null or p_bio_type not in (1,9)
      or p_no is null or p_no not between 0 and 9 or (p_bio_type=9 and p_no<>0) then return null; end if;
  select q.* into v_cmd from public.biometric_device_commands q
    join public.biometric_devices d on d.serial=q.device_serial and d.organization_id=q.organization_id and d.integration_id=q.integration_id
    join public.biometric_device_enrollments e on e.id=q.device_enrollment_id and e.device_id=d.id
      and e.member_id=q.member_id and e.enrollment_id=q.enrollment_id and e.enabled
    join public.members m on m.id=e.member_id and m.organization_id=e.organization_id
    where d.serial=upper(btrim(coalesce(p_serial,''))) and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and app.smart_access_active(d.organization_id) and m.deleted_at is null
      and q.kind=case when p_bio_type=9 then 'enroll_face' else 'enroll_fingerprint' end and q.enrollment_id=p_pin and q.status='sent'
      and position(E'\tNO='||p_no||E'\t' in q.command_text)>0
      and q.sent_at>=clock_timestamp()-interval '10 minutes' and q.handback_authorized_at is null
    order by q.sent_at desc limit 1 for update of q;
  if not found then return null; end if;
  update public.biometric_device_commands set handback_authorized_at=clock_timestamp(),
    handback_device_cmd_id=nextval('app.biometric_handback_command_ids'),
    result_detail=case when p_bio_type=9 then 'Face captured. Waiting for the device to confirm it is saved.' else 'Fingerprint captured. Waiting for the device to confirm it is saved.' end
    where id=v_cmd.id returning * into v_cmd;
  perform app.biometric_set_device_credential((select id from biometric_devices where serial=v_cmd.device_serial),v_cmd.enrollment_id,app.biometric_credential_of(v_cmd.kind),'installing');
  return jsonb_build_object('command_id',v_cmd.id,'device_cmd_id',v_cmd.handback_device_cmd_id);
end $$;

revoke all on function public.prepare_biometric_handback_for_type(text,text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.prepare_biometric_handback_for_type(text,text,integer,integer) to service_role;
drop function if exists public.prepare_biometric_handback_for_type(text,text,integer);


-- ==================== 0140_biometric_enrollment_retry_and_live_attendance.sql ====================
-- Smart Access: an owner-visible, bounded enrollment retry and live attendance.
-- Requires 0139. Applied only after the owner approves the dev rollout.

create or replace function public.retry_stale_biometric_enrollment(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
  v_command public.biometric_device_commands%rowtype;
begin
  if p_kind not in ('enroll_face', 'enroll_fingerprint') then
    raise exception 'Only a face or fingerprint scan can be retried.' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id and status = 'active';
  if not found or v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused or this device is unavailable.' using errcode = '22023';
  end if;
  if auth.uid() is null or not (v_dev.organization_id = any (app.current_user_org_ids()))
    or not app.is_owner_or_staff(v_dev.organization_id) or not app.smart_access_active(v_dev.organization_id)
    or (not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids()))) then
    raise exception 'You cannot retry enrollments on this device.' using errcode = '42501';
  end if;
  select * into v_member from public.members where id = p_member_id and organization_id = v_dev.organization_id and deleted_at is null;
  if not found or not (v_member.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot retry this member.' using errcode = '42501';
  end if;
  select * into v_identity from public.biometric_device_enrollments
    where device_id = p_device_id and member_id = p_member_id and enabled = true;
  if not found then
    raise exception 'This member is not linked to the device.' using errcode = 'P0002';
  end if;

  -- Serialize with the device's claim. A live scan, including its hand-back, is never interrupted.
  perform pg_advisory_xact_lock(hashtextextended('essl-claim:' || v_dev.serial, 0));
  select * into v_command from public.biometric_device_commands
    where device_enrollment_id = v_identity.id and device_serial = v_dev.serial
      and member_id = p_member_id and kind = p_kind and status = 'sent'
    order by sent_at desc limit 1 for update;
  if not found or greatest(v_command.sent_at, v_command.capture_completed_at, v_command.handback_authorized_at)
       >= clock_timestamp() - interval '2 minutes' then
    raise exception 'That scan is still waiting for the device.' using errcode = '23505';
  end if;
  update public.biometric_device_commands
    set status = 'failed', completed_at = clock_timestamp(),
        result_detail = 'The device did not finish the scan within two minutes. Retried by the user.'
    where id = v_command.id and status = 'sent';
  perform app.biometric_set_device_credential(p_device_id, v_identity.enrollment_id,
    app.biometric_credential_of(p_kind), 'failed');
  return public.queue_biometric_command(p_kind, p_device_id, p_member_id, p_finger_id);
end;
$$;

revoke all on function public.retry_stale_biometric_enrollment(text, uuid, uuid, integer) from public, anon;
grant execute on function public.retry_stale_biometric_enrollment(text, uuid, uuid, integer) to authenticated;

-- RLS on member_attendance_events already restricts each event to visible members.
-- One insert notification refreshes the open member calendar, with a slow fallback when offline.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public'
                       and tablename = 'member_attendance_events') then
    alter publication supabase_realtime add table public.member_attendance_events;
  end if;
end;
$$;


-- ==================== 0141_ac_remote_rfid_card_enrollment.sql ====================
-- AC Push remote RFID card registration. Requires 0140 and 0139.
-- Registration is device-reported; physical card acceptance remains a separate test.

alter table public.biometric_device_enrollments
  add column if not exists card_retry_failed_at timestamptz;

alter table public.biometric_device_commands
  drop constraint if exists biometric_device_commands_kind_check;
alter table public.biometric_device_commands
  add constraint biometric_device_commands_kind_check
  check (kind in ('info','sync_users','query_user','upsert_user','enroll_face','enroll_fingerprint','enroll_card',
                 'delete_user','authorize_user','delete_authorization','set_validity'));

create or replace function app.biometric_credential_of(p_kind text)
returns text language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case p_kind when 'enroll_face' then 'face' when 'enroll_fingerprint' then 'fingerprint'
    when 'enroll_card' then 'card' end;
$$;

create or replace function app.biometric_set_device_credential(
  p_device uuid, p_enrollment_id text, p_credential text, p_status text, p_stamp boolean default false
)
returns void language sql set search_path=public,app,pg_temp as $$
  update public.biometric_device_enrollments
     set face_status = case when p_credential='face'
           then case when p_status='failed' and face_enrolled_at is not null then 'enrolled' else p_status end
           else face_status end,
         face_enrolled_at = case when p_credential='face' and p_stamp then now() else face_enrolled_at end,
         face_retry_failed_at = case when p_credential='face'
           then case when p_status='failed' and face_enrolled_at is not null then now()
                     when p_status='pending' or p_stamp then null else face_retry_failed_at end
           else face_retry_failed_at end,
         fingerprint_status = case when p_credential='fingerprint'
           then case when p_status='failed' and fingerprint_enrolled_at is not null then 'enrolled' else p_status end
           else fingerprint_status end,
         fingerprint_enrolled_at = case when p_credential='fingerprint' and p_stamp then now() else fingerprint_enrolled_at end,
         fingerprint_retry_failed_at = case when p_credential='fingerprint'
           then case when p_status='failed' and fingerprint_enrolled_at is not null then now()
                     when p_status='pending' or p_stamp then null else fingerprint_retry_failed_at end
           else fingerprint_retry_failed_at end,
         card_status = case when p_credential='card'
           then case when p_status='failed' and card_enrolled_at is not null then 'enrolled' else p_status end
           else card_status end,
         card_enrolled_at = case when p_credential='card' and p_stamp then now() else card_enrolled_at end,
         card_retry_failed_at = case when p_credential='card'
           then case when p_status='failed' and card_enrolled_at is not null then now()
                     when p_status='pending' or p_stamp then null else card_retry_failed_at end
           else card_retry_failed_at end
   where device_id=p_device and enrollment_id=p_enrollment_id;
$$;

create or replace function app.biometric_revert_device_credential(
  p_device uuid, p_enrollment_id text, p_credential text
)
returns void language sql set search_path=public,app,pg_temp as $$
  update public.biometric_device_enrollments
     set face_status=case when p_credential='face' then case when face_enrolled_at is not null then 'enrolled' else 'none' end else face_status end,
         fingerprint_status=case when p_credential='fingerprint' then case when fingerprint_enrolled_at is not null then 'enrolled' else 'none' end else fingerprint_status end,
         card_status=case when p_credential='card' then case when card_enrolled_at is not null then 'enrolled' else 'none' end else card_status end
   where device_id=p_device and enrollment_id=p_enrollment_id;
$$;

create or replace function public.queue_card_enrollment(p_device_id uuid,p_member_id uuid)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
  v_old public.biometric_device_commands%rowtype;
  v_command_id uuid;
begin
  select * into v_dev from public.biometric_devices where id=p_device_id and status='active';
  if not found then raise exception 'That device is unavailable.' using errcode='P0002'; end if;
  if v_dev.push_dialect<>'acc' then
    raise exception 'Remote RFID card scanning needs an access-control device.' using errcode='22023';
  end if;
  if v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused for review.' using errcode='22023';
  end if;
  if auth.uid() is null or not (v_dev.organization_id=any(app.current_user_org_ids()))
    or not app.is_owner_or_staff(v_dev.organization_id) or not app.smart_access_active(v_dev.organization_id)
    or (not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id=any(app.current_user_branch_ids()))) then
    raise exception 'You cannot enroll cards on this device.' using errcode='42501';
  end if;
  select * into v_member from public.members where id=p_member_id and organization_id=v_dev.organization_id and deleted_at is null;
  if not found or not (v_member.branch_id=any(app.current_user_branch_ids())) then
    raise exception 'You cannot enroll this member.' using errcode='42501';
  end if;
  if not app.biometric_inventory_ready(v_dev.id) then
    raise exception 'MyFitDesk is reading the complete user list on this device.' using errcode='55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_dev.serial,0));
  perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
  select * into v_identity from public.biometric_device_enrollments
    where device_id=v_dev.id and member_id=p_member_id for update;
  if not found then
    -- Reuse the established allocator and read-before-write user creation.
    perform public.queue_biometric_command('upsert_user',v_dev.id,p_member_id,0);
    select * into v_identity from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
  end if;
  if not found or not v_identity.enabled or v_identity.source<>'allocated' or v_identity.enrollment_id !~ '^[0-9]{1,9}$' then
    raise exception 'Link a MyFitDesk-created device ID before scanning a card.' using errcode='22023';
  end if;
  if not v_identity.is_present and not exists(
    select 1 from public.biometric_device_commands where device_enrollment_id=v_identity.id
      and kind='upsert_user' and status in('queued','sent')) then
    perform public.queue_biometric_command('upsert_user',v_dev.id,p_member_id,0);
  end if;

  select * into v_old from public.biometric_device_commands
    where device_enrollment_id=v_identity.id and kind='enroll_card' and status in('queued','sent')
    order by created_at desc limit 1 for update;
  if found then
    if v_old.status='queued' or v_old.sent_at >= clock_timestamp()-interval '2 minutes' then
      raise exception 'That card scan is already waiting for the device.' using errcode='23505';
    end if;
    update public.biometric_device_commands set status='failed',completed_at=clock_timestamp(),
      result_detail='The device did not finish the card scan within two minutes. Retried by the user.'
      where id=v_old.id;
    perform app.biometric_set_device_credential(v_dev.id,v_identity.enrollment_id,'card','failed');
  end if;

  insert into public.biometric_device_commands
    (organization_id,integration_id,device_serial,kind,enrollment_id,member_id,command_text,requested_by)
  values (v_dev.organization_id,v_dev.integration_id,v_dev.serial,'enroll_card',v_identity.enrollment_id,p_member_id,
    'ENROLL_INFO TYPE=0'||E'\tPIN='||v_identity.enrollment_id||E'\tRETRY=3\tMODE=1',auth.uid())
  returning id into v_command_id;
  perform app.biometric_set_device_credential(v_dev.id,v_identity.enrollment_id,'card','pending');
  return v_command_id;
end;
$$;

revoke all on function public.queue_card_enrollment(uuid,uuid) from public,anon;
grant execute on function public.queue_card_enrollment(uuid,uuid) to authenticated;

-- A failed user creation must not leave a card scan in the queue for a missing person.
create or replace function app.biometric_cancel_card_after_user_failure()
returns trigger language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if new.kind='upsert_user' and new.status in('failed','expired','cancelled')
     and new.status is distinct from old.status then
    update public.biometric_device_commands set status='cancelled',completed_at=clock_timestamp(),
      result_detail='The device did not finish creating the user.'
      where device_enrollment_id=new.device_enrollment_id and kind='enroll_card' and status='queued';
    perform app.biometric_revert_device_credential(
      (select device_id from public.biometric_device_enrollments where id=new.device_enrollment_id),new.enrollment_id,'card');
  end if;
  return new;
end;
$$;
drop trigger if exists biometric_cancel_card_after_user_failure on public.biometric_device_commands;
create trigger biometric_cancel_card_after_user_failure after update of status on public.biometric_device_commands
  for each row execute function app.biometric_cancel_card_after_user_failure();

revoke execute on function app.biometric_credential_of(text),
  app.biometric_set_device_credential(uuid,text,text,text,boolean),
  app.biometric_revert_device_credential(uuid,text,text),
  app.biometric_cancel_card_after_user_failure() from public,anon,authenticated;


-- ==================== 0142_member_code_as_device_id.sql ====================
-- 0142 — a member's device ID is their member ID.
--
-- Until now the first enrollment gave a member "the next free number" (100, 101, …). The owner
-- wants the member ID already printed on the profile (e.g. GS99398A: gym initials, five phone
-- digits, a letter) to be the ID on the device, so the device, the profile and the ID card all
-- show the same value.
--
-- Only the allocator changes. `queue_biometric_command` already treats the allocated value as a
-- starting preference: if that value is already held on the device, or already linked to
-- someone on that device, it reserves a different free numeric PIN instead. So a clash degrades
-- to the old behaviour rather than failing. Members who already hold a number keep it (the
-- allocator returns the existing mapping first, as before).
--
-- The device accepts letter IDs of this shape: user ZZ84748A held a fingerprint and passed the
-- date tests on device NYU7252101091 on 2026-10-25 (SMART-ACCESS.md).

create or replace function public.allocate_biometric_enrollment(p_member_id uuid, p_device_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
  v_int public.biometric_integrations%rowtype;
  v_existing text;
  v_next bigint;
  v_id text;
  v_serial text;
begin
  select * into v_member from public.members where id = p_member_id;
  if not found or v_member.deleted_at is not null then
    raise exception 'Member not found.' using errcode = 'P0002';
  end if;
  if auth.uid() is null
     or not (v_member.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_member.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot enroll this member.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_member.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;

  select d.serial into v_serial from public.biometric_devices d
   where d.id = p_device_id and d.organization_id = v_member.organization_id;

  -- One allocation at a time per gym.
  select * into v_int from public.biometric_integrations
   where organization_id = v_member.organization_id and provider = 'essl' for update;
  if not found then
    raise exception 'Smart Access is not set up for this gym.' using errcode = 'P0002';
  end if;

  select essl_enrollment_id into v_existing from public.member_biometric_enrollments
   where integration_id = v_int.id and member_id = p_member_id;
  if v_existing is not null then
    return jsonb_build_object('enrollment_id', v_existing, 'allocated', false);
  end if;

  -- Preferred: the member ID, when it fits the ID shape and nobody else in the gym holds it.
  if v_member.member_code is not null
     and v_member.member_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
     and not exists (
       select 1 from public.biometric_enrollment_ids x
        where x.integration_id = v_int.id and x.enrollment_id = v_member.member_code) then
    v_id := v_member.member_code;
  else
    -- Fallback: the lowest free number at or above the floor. Candidates are the floor and
    -- every number just after a taken one; the first that is itself free wins.
    select min(c.n) into v_next
      from (
        select v_int.enrollment_id_floor::bigint as n
        union all
        select l.enrollment_number + 1
          from public.biometric_enrollment_ids l
         where l.integration_id = v_int.id and l.enrollment_number >= v_int.enrollment_id_floor
      ) c
     where not exists (
       select 1 from public.biometric_enrollment_ids x
        where x.integration_id = v_int.id and x.enrollment_number = c.n);
    if v_next is null or v_next > 999999999 then
      raise exception 'No free enrollment numbers are left.' using errcode = '53400';
    end if;
    v_id := v_next::text;
  end if;

  insert into public.biometric_enrollment_ids
    (organization_id, integration_id, enrollment_id, holder, member_id, source, origin_device_serial)
  values (v_member.organization_id, v_int.id, v_id, 'member', p_member_id, 'allocated', v_serial);

  insert into public.member_biometric_enrollments (organization_id, member_id, integration_id, essl_enrollment_id)
  values (v_member.organization_id, p_member_id, v_int.id, v_id);

  return jsonb_build_object('enrollment_id', v_id, 'allocated', true);
end;
$$;


-- ==================== 0143_allow_fingerprint_installation_status.sql ====================
-- AC fingerprint capture uses the same installation states as face capture.
-- 0139 started setting `installing` during template hand-back, but the older
-- fingerprint CHECK still rejected it. The resulting 23514 made the relay's
-- signed authorization return 503, so the device never received its template.
alter table public.biometric_device_enrollments
  drop constraint if exists biometric_device_enrollments_fingerprint_status_check;
alter table public.biometric_device_enrollments
  add constraint biometric_device_enrollments_fingerprint_status_check
  check (fingerprint_status in
    ('none','pending','awaiting_device','installing','unverified','enrolled','failed'));


-- ==================== 0144_reuse_confirmed_device_member_for_biometric_retry.sql ====================
-- A repeat face/fingerprint scan for an ID already allocated to this member
-- can use the last complete device inventory. New IDs and user writes still
-- require the five-minute complete-inventory preflight.
create or replace function app.biometric_existing_credential_target_ready(p_device uuid, p_member uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists (
    select 1 from public.biometric_devices d
    join public.biometric_device_enrollments e on e.device_id=d.id
    join public.biometric_device_users u on u.device_serial=d.serial
      and u.integration_id=d.integration_id and u.enrollment_id=e.enrollment_id
    join app.biometric_inventory_reads r on r.device_id=d.id
    where d.id=p_device and d.status='active' and d.writes_quarantined_at is null
      and e.member_id=p_member and e.organization_id=d.organization_id
      and e.integration_id=d.integration_id and e.enabled and e.is_present
      and e.source='allocated' and r.status='complete'
      and r.completed_at=d.users_synced_at
      and r.completed_at>=now()-interval '24 hours'
      and u.confirmed_at>=r.completed_at-interval '1 minute'
      and not exists(select 1 from public.biometric_device_commands c
        where c.device_enrollment_id=e.id and c.kind in ('delete_user','delete_authorization')
          and c.status in ('queued','sent'))
      and not exists(select 1 from app.biometric_removal_checks c
        where c.device_id=d.id and c.status in ('awaiting_result','awaiting_read'))
  );
$$;
revoke all on function app.biometric_existing_credential_target_ready(uuid,uuid) from public,anon,authenticated;
grant execute on function app.biometric_existing_credential_target_ready(uuid,uuid) to service_role;

create or replace function app.biometric_write_inventory_allowed(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
 select (app.biometric_write_inventory_before_removal(p_command) or exists (select 1 from public.biometric_device_commands c join public.biometric_device_enrollments e on e.id=c.device_enrollment_id where c.id=p_command and c.kind in ('enroll_face','enroll_fingerprint') and app.biometric_existing_credential_target_ready(e.device_id,e.member_id))) and exists(
  select 1 from public.biometric_device_commands c join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
   join public.biometric_devices d on d.id=e.device_id where c.id=p_command and d.writes_quarantined_at is null
   and (c.kind not in('delete_user','delete_authorization') or app.biometric_removal_supported(d.id))
   and not exists(select 1 from app.biometric_removal_checks r where r.device_id=d.id and r.status in('awaiting_result','awaiting_read')));
$$;

create or replace function public.queue_biometric_command(
  p_kind text,
  p_device_id uuid,
  p_member_id uuid default null,
  p_finger_id integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text;
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_ledger public.biometric_device_enrollments%rowtype;
  v_preferred_source text;
  v_number bigint;
  v_enrollment text;
  v_text text;
  v_id uuid;
  v_credential text := app.biometric_credential_of(p_kind);
begin
  if p_kind not in ('info', 'sync_users', 'query_user', 'upsert_user', 'enroll_face', 'enroll_fingerprint') then
    raise exception 'Unsupported command' using errcode = '22023';
  end if;
  select * into v_dev from public.biometric_devices where id = p_device_id;
  if not found or v_dev.status <> 'active' then
    raise exception 'That device is not linked to a gym or is disabled.' using errcode = 'P0002';
  end if;
  v_serial := v_dev.serial;
  if p_kind not in('info','sync_users','query_user') and v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused for review. Contact MyFitDesk support.' using errcode='22023';
  end if;
  if auth.uid() is null
     or not (v_dev.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_dev.organization_id) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_dev.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;
  -- Staff reach only the devices of their own branches.
  if not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot send commands to this device.' using errcode = '42501';
  end if;

  if p_kind in ('upsert_user','enroll_face','enroll_fingerprint') and not app.biometric_inventory_ready(v_dev.id) and not (p_kind in ('enroll_face','enroll_fingerprint') and app.biometric_existing_credential_target_ready(v_dev.id,p_member_id)) then
    raise exception 'MyFitDesk is reading the complete user list on this device. Try again in a minute.' using errcode='55000';
  end if;
  if p_kind = 'info' then
    if not app.is_owner(v_dev.organization_id) then
      raise exception 'Only the owner can read device information.' using errcode = '42501';
    end if;
    v_text := app.biometric_command_text_for(v_dev.push_dialect, 'info', null);
  elsif p_kind = 'sync_users' then
    return app.ensure_biometric_inventory_read(v_dev.id);
  else
    select * into v_member from public.members where id = p_member_id;
    if not found or v_member.deleted_at is not null or v_member.organization_id <> v_dev.organization_id then
      raise exception 'Member not found.' using errcode = 'P0002';
    end if;
    if not (v_member.branch_id = any (app.current_user_branch_ids())) then
      raise exception 'You cannot enroll this member.' using errcode = '42501';
    end if;

    -- Ownership is local to this device; a preferred gym ID is only a starting number.
    perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
    select * into v_ledger from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
    if found then
      if exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=v_ledger.id
        and c.kind in('delete_user','delete_authorization') and c.status in('queued','sent'))
        or exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
        raise exception 'Device removal is still finishing. Wait for confirmation before enrolling again.' using errcode='22023';
      end if;
      if not v_ledger.is_present and v_ledger.disabled_reason in('removed','missing') and v_dev.branch_id=v_member.branch_id
        and not exists(select 1 from public.biometric_device_users where device_serial=v_serial and integration_id=v_dev.integration_id and enrollment_id=v_ledger.enrollment_id) then
        update public.biometric_device_enrollments set enabled=true,source='allocated',disabled_reason=null,
          validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_ledger.id returning * into v_ledger;
      end if;
      if not v_ledger.enabled then
        raise exception 'Link this member to this device again before enrolling.' using errcode='22023';
      end if;
      v_enrollment:=v_ledger.enrollment_id;
    else
      -- A known gym ID never bypasses reading a different device first.
      if v_dev.users_synced_at is null or v_dev.users_synced_at<now()-interval '12 hours'
        or exists(select 1 from public.biometric_device_commands c where c.integration_id=v_dev.integration_id
          and c.device_serial=v_serial and c.kind='sync_users' and c.status in ('queued','sent')) then
        raise exception 'MyFitDesk is reading the users on this device. Try again in a minute.' using errcode='55000';
      end if;
      select e.essl_enrollment_id,l.source into v_enrollment,v_preferred_source
        from public.member_biometric_enrollments e join public.biometric_enrollment_ids l
          on l.integration_id=e.integration_id and l.enrollment_id=e.essl_enrollment_id
        where e.integration_id=v_dev.integration_id and e.member_id=p_member_id;
      if v_enrollment is null then
        v_enrollment:=(public.allocate_biometric_enrollment(p_member_id,p_device_id)->>'enrollment_id');
        v_preferred_source:='allocated';
      end if;
      if v_preferred_source<>'allocated' then
        raise exception 'Link the member to their ID on this device before enrolling.' using errcode='22023';
      end if;
      if exists(select 1 from public.biometric_device_users u where u.integration_id=v_dev.integration_id
          and u.device_serial=v_serial and u.enrollment_id=v_enrollment)
        or exists(select 1 from public.biometric_device_enrollments e where e.device_id=v_dev.id and e.enrollment_id=v_enrollment) then
        -- The preferred number belongs to somebody on this device. Reserve a different free PIN.
        with taken as (
          select u.enrollment_id as pin from public.biometric_device_users u
            where u.integration_id=v_dev.integration_id and u.device_serial=v_serial
          union select e.enrollment_id from public.biometric_device_enrollments e where e.device_id=v_dev.id
        ), candidates as (
          select 1::bigint n union select pin::bigint+1 from taken where pin ~ '^[0-9]{1,9}$'
        ) select min(n) into v_number from candidates where n between 1 and 999999999
            and not exists(select 1 from taken where pin=n::text);
        if v_number is null then raise exception 'No free device IDs are left.' using errcode='53400'; end if;
        v_enrollment:=v_number::text;
      end if;
      insert into public.biometric_device_enrollments
        (device_id,device_serial,organization_id,integration_id,enrollment_id,member_id,source,confirmed_by)
        values(v_dev.id,v_serial,v_dev.organization_id,v_dev.integration_id,v_enrollment,p_member_id,'allocated',auth.uid())
        returning * into v_ledger;
    end if;

    -- upsert_user blanks the card, password and validity of an existing user, so it is only for IDs
    -- MyFitDesk created. Biometric enrollment only changes the biometrics of the person who holds the ID.
    if p_kind = 'upsert_user' and v_ledger.source <> 'allocated' then
      raise exception 'That ID already exists on the device, so MyFitDesk will not overwrite its details.' using errcode = '22023';
    end if;
    if p_kind = 'upsert_user' then
      v_text := app.biometric_upsert_text(v_dev.push_dialect, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id);
    else
      v_text := app.biometric_command_text_for(
        v_dev.push_dialect, p_kind, v_enrollment,
        concat_ws(' ', v_member.first_name, v_member.last_name), p_finger_id);
    end if;

    -- A user MyFitDesk created has to exist on the device before it can be enrolled, so the first
    -- enrollment on a device queues the user first (and, on a door-control device, the permission to
    -- open the door). The queue runs them in order, one at a time.
    if p_kind in ('enroll_face', 'enroll_fingerprint') and v_ledger.source = 'allocated'
       and not v_ledger.is_present
       and not exists (
         select 1 from public.biometric_device_commands c
          where c.integration_id = v_dev.integration_id and c.device_serial = v_serial
            and c.kind = 'upsert_user' and c.enrollment_id = v_enrollment and c.status in ('queued', 'sent')) then
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'upsert_user', v_enrollment, p_member_id,
              app.biometric_upsert_text(v_dev.push_dialect, v_enrollment, concat_ws(' ', v_member.first_name, v_member.last_name), p_member_id),
              auth.uid());
      if v_dev.push_dialect = 'acc' then
        begin
          insert into public.biometric_device_commands
            (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
          values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
                  app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
        exception when unique_violation then
          null; -- already waiting
        end;
      end if;
    end if;
  end if;

  begin
    insert into public.biometric_device_commands
      (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
    values (v_dev.organization_id, v_dev.integration_id, v_serial, p_kind, v_enrollment, p_member_id, v_text, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That is already waiting for the device.' using errcode = '23505';
  end;

  -- Creating a person on its own (no enrollment after it) still needs the door permission.
  if p_kind = 'upsert_user' and v_dev.push_dialect = 'acc' then
    begin
      insert into public.biometric_device_commands
        (organization_id, integration_id, device_serial, kind, enrollment_id, member_id, command_text, requested_by)
      values (v_dev.organization_id, v_dev.integration_id, v_serial, 'authorize_user', v_enrollment, p_member_id,
              app.biometric_command_text_for('acc', 'authorize_user', v_enrollment), auth.uid());
    exception when unique_violation then
      null;
    end;
  end if;

  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_enrollment, v_credential, 'pending');
  end if;
  return v_id;
end;
$$;


-- ==================== 0145_live_biometric_enrollment_status.sql ====================
-- Notify the member page when a credential changes state. RLS on this table
-- restricts each subscriber; payloads contain status only, never templates.
do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables
       where pubname='supabase_realtime' and schemaname='public'
         and tablename='biometric_device_enrollments') then
    alter publication supabase_realtime add table public.biometric_device_enrollments;
  end if;
end;
$$;


-- ==================== 0146_scoped_biometric_validity_trial.sql ====================
-- 0146: allow one exact-firmware, exact-command date update for physical
-- credential-preservation acceptance. General date dispatch remains gated.
-- Requires 0137 and 0139. This migration does not arm any trial.
create table if not exists app.biometric_validity_trials (
  command_id uuid primary key references public.biometric_device_commands(id) on delete cascade,
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  firmware text not null check (firmware <> ''),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  check (expires_at > created_at and expires_at <= created_at + interval '15 minutes')
);
alter table app.biometric_validity_trials enable row level security;
revoke all on app.biometric_validity_trials from public, anon, authenticated, service_role;

create or replace function app.biometric_validity_trial_allowed(p_command uuid)
returns boolean language sql stable security definer set search_path=public,app,pg_temp as $$
  select exists (
    select 1 from app.biometric_validity_trials t
    join public.biometric_device_commands c on c.id=t.command_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
    join public.biometric_devices d on d.id=t.device_id
    join public.members m on m.id=t.member_id
    where t.command_id=p_command and t.expires_at>now()
      and c.kind='set_validity' and c.status='queued'
      and c.member_id=t.member_id and c.enrollment_id=e.enrollment_id
      and e.device_id=d.id and e.member_id=m.id and e.enabled and e.is_present
      and e.organization_id=d.organization_id and m.organization_id=d.organization_id
      and d.serial=c.device_serial and d.status='active' and d.push_dialect='acc'
      and d.writes_quarantined_at is null and d.firmware=t.firmware
      and m.deleted_at is null
  );
$$;
revoke all on function app.biometric_validity_trial_allowed(uuid) from public, anon, authenticated, service_role;

-- claim_next_biometric_command is redefined below from 0139, changing only
-- the set_validity filter to also accept the one registered trial command.

do $$
declare
  v_definition text;
  v_old text := 'and (kind<>''set_validity'' or app.biometric_validity_supported(v_dev.id))';
  v_new text := 'and (kind<>''set_validity'' or app.biometric_validity_supported(v_dev.id) or app.biometric_validity_trial_allowed(id))';
begin
  v_definition := pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure);
  if v_definition is null or length(v_definition)-length(replace(v_definition,v_old,'')) <> length(v_old) then
    raise exception 'The current device claim function is not the expected 0139 version; review it before adding a trial.';
  end if;
  execute replace(v_definition,v_old,v_new);
end;
$$;

-- ==================== 0147_pause_duplicate_fingerprint_enrollment.sql ====================
-- 0147: per-device emergency pause for fingerprint enrollment while duplicate
-- biometric identities are investigated. Existing fingerprints and face/card
-- enrollment remain usable. The pause is set separately for the dev device.
alter table public.biometric_devices
  add column if not exists fingerprint_enrollment_paused_at timestamptz;

create or replace function app.reject_paused_fingerprint_enrollment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app, pg_temp
as $$
begin
  if new.kind = 'enroll_fingerprint' and exists (
    select 1 from public.biometric_devices d
    where d.serial = new.device_serial
      and d.fingerprint_enrollment_paused_at is not null
  ) then
    raise exception 'Fingerprint enrollment is temporarily paused for this device.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.reject_paused_fingerprint_enrollment()
  from public, anon, authenticated, service_role;

drop trigger if exists reject_paused_fingerprint_enrollment
  on public.biometric_device_commands;
create trigger reject_paused_fingerprint_enrollment
  before insert on public.biometric_device_commands
  for each row execute function app.reject_paused_fingerprint_enrollment();


-- ==================== 0148_scoped_fingerprint_reenrollment_trial.sql ====================
-- 0148: one-use exception for an already enrolled fingerprint on a paused
-- device. This permits a measured re-enrollment without reopening new or
-- cross-user fingerprint enrollment. The trial is armed separately on dev.
create table if not exists app.biometric_fingerprint_trials (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  enrollment_id text not null,
  firmware text not null check (firmware <> ''),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  command_id uuid,
  check (expires_at > created_at and expires_at <= created_at + interval '10 minutes')
);
alter table app.biometric_fingerprint_trials enable row level security;
revoke all on app.biometric_fingerprint_trials
  from public, anon, authenticated, service_role;
create unique index if not exists biometric_fingerprint_trials_one_open_per_device
  on app.biometric_fingerprint_trials(device_id) where consumed_at is null;

create or replace function app.reject_paused_fingerprint_enrollment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, app, pg_temp
as $$
declare
  v_trial uuid;
begin
  if new.kind <> 'enroll_fingerprint' then return new; end if;
  if not exists (
    select 1 from public.biometric_devices d
    where d.serial = new.device_serial
      and d.fingerprint_enrollment_paused_at is not null
  ) then return new; end if;

  update app.biometric_fingerprint_trials t
    set consumed_at = clock_timestamp(), command_id = new.id
    from public.biometric_devices d,
         public.biometric_device_enrollments e
    where t.device_id = d.id and d.serial = new.device_serial
      and d.status = 'active' and d.firmware = t.firmware
      and d.fingerprint_enrollment_paused_at is not null
      and e.device_id = d.id and e.member_id = new.member_id
      and e.enrollment_id = new.enrollment_id
      and e.organization_id = new.organization_id
      and e.integration_id = new.integration_id
      and e.enabled and e.is_present
      and e.fingerprint_enrolled_at is not null
      and t.member_id = e.member_id and t.enrollment_id = e.enrollment_id
      and t.consumed_at is null and t.expires_at > now()
    returning t.id into v_trial;
  if v_trial is null then
    raise exception 'Fingerprint enrollment is temporarily paused for this device.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.reject_paused_fingerprint_enrollment()
  from public, anon, authenticated, service_role;


-- ==================== 0149_sync_member_name_to_door_device.sql ====================
-- 0149: send a member's name to the door device together with their access dates, and when the
-- name is edited in MyFitDesk. Requires 0137 (sparse date updates) and 0146.
--
-- The name rides on the same sparse "DATA UPDATE user Pin=..." command the dates use, so a rename
-- is just another revision of that command. It is OFF until a device is opened for it:
--   * biometric_devices.name_update_firmware / name_update_verified_at: the exact firmware on
--     which a name-carrying update has been proven to keep face and fingerprint (device-wide), or
--   * app.biometric_name_trials: one member on one device, for one hour, to run that proof.
-- With neither, every command is byte-for-byte what it was before this migration.
--
-- A name that cleans down to nothing (for example one written only in another script) is never
-- sent, so the device keeps the name it has rather than being overwritten with "Member".

alter table public.biometric_devices
  add column if not exists name_update_firmware text,
  add column if not exists name_update_verified_at timestamptz;
alter table public.biometric_device_enrollments
  add column if not exists desired_name text,
  add column if not exists confirmed_name text;
alter table public.biometric_device_commands
  add column if not exists device_name text;

create table if not exists app.biometric_name_trials (
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  firmware text not null check (firmware <> ''),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  primary key (device_id, member_id),
  check (expires_at > created_at and expires_at <= created_at + interval '60 minutes')
);
alter table app.biometric_name_trials enable row level security;
revoke all on app.biometric_name_trials from public, anon, authenticated, service_role;

-- The name as the device will show it, or null when there is nothing safe to send.
create or replace function app.biometric_name_for_device(p_first text, p_last text)
returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select nullif(btrim(left(btrim(regexp_replace(coalesce(concat_ws(' ', p_first, p_last), ''), '[^A-Za-z0-9 .''-]', '', 'g')), 24)), '');
$$;

-- The name to put on an update for this member on this device, or null (not allowed / nothing safe).
create or replace function app.biometric_member_device_name(p_device uuid, p_member uuid)
returns text language plpgsql stable security definer set search_path = public, app, pg_temp as $$
begin
  if not app.biometric_validity_supported(p_device) then return null; end if;
  if not exists (
    select 1 from public.biometric_devices d
     where d.id = p_device and nullif(d.firmware, '') is not null
       and ((d.name_update_verified_at is not null and d.name_update_firmware = d.firmware)
         or exists (select 1 from app.biometric_name_trials t
                     where t.device_id = d.id and t.member_id = p_member
                       and t.firmware = d.firmware and t.expires_at > now()))
  ) then return null; end if;
  return (select app.biometric_name_for_device(m.first_name, m.last_name) from public.members m where m.id = p_member);
end $$;

-- Same command as app.biometric_validity_text(pin, start, end) plus the name when there is one.
create or replace function app.biometric_validity_text(p_pin text, p_start date, p_end date, p_name text)
returns text language plpgsql immutable set search_path = app, pg_temp as $$
declare v_text text := app.biometric_validity_text(p_pin, p_start, p_end);
begin
  if p_name is null then return v_text; end if;
  if p_name !~ '^[A-Za-z0-9 .''-]{1,24}$' then raise exception 'Invalid device name' using errcode = '22023'; end if;
  return v_text || E'\tName=' || p_name;
end $$;

create or replace function app.queue_member_validity(p_member_id uuid, p_serial text default null)
returns integer language plpgsql security definer set search_path = public, app, pg_temp as $$
declare m public.members%rowtype; w record; e public.biometric_device_enrollments%rowtype; d record;
 v_done integer := 0; v_updated integer; v_name text;
begin
 select * into m from public.members where id = p_member_id;
 if not found or m.deleted_at is not null or not app.smart_access_active(m.organization_id) then return 0; end if;
 select * into w from app.member_door_window(m.id);
 for d in select x.id, x.serial from public.biometric_devices x join public.biometric_device_enrollments i on i.device_id = x.id
   where i.member_id = m.id and i.organization_id = m.organization_id and i.enabled and x.status = 'active' and x.push_dialect = 'acc'
     and (p_serial is null or x.serial = upper(btrim(p_serial))) order by x.id
 loop
   perform pg_advisory_xact_lock(hashtextextended('essl-validity:' || d.id::text || ':' || m.id::text, 0));
   select * into e from public.biometric_device_enrollments where device_id = d.id and member_id = m.id and enabled for update;
   if not found then continue; end if;
   v_name := app.biometric_member_device_name(d.id, m.id);
   -- The revision moves when the dates move, or when the name the device should show moves, or when
   -- everything is settled but the device was never told this name (for example a trial expired).
   update public.biometric_device_enrollments set desired_valid_from = w.start_date, desired_valid_until = w.end_date,
     desired_validity_revision = desired_validity_revision + case
       when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision = 0 then 1
       when v_name is not null and desired_name is distinct from v_name then 1
       when v_name is not null and validity_confirmed_at is not null and confirmed_validity_revision = desired_validity_revision
            and confirmed_name is distinct from v_name then 1
       else 0 end,
     desired_name = coalesce(v_name, desired_name),
     validity_evaluated_at = clock_timestamp() where id = e.id returning * into e;
   -- A queued creation can still use a complete new-user row. Never rewrite an existing one.
   update public.biometric_device_commands set command_text = app.biometric_upsert_text('acc', e.enrollment_id, concat_ws(' ', m.first_name, m.last_name), m.id),
     validity_start_date = w.start_date, validity_end_date = w.end_date, validity_revision = e.desired_validity_revision
     where device_enrollment_id = e.id and kind = 'upsert_user' and status = 'queued' and not e.is_present;
   get diagnostics v_updated = row_count;
   if v_updated > 0 then v_done := v_done + 1; continue; end if;
   if not e.is_present and not exists (select 1 from public.biometric_device_commands where device_enrollment_id = e.id and kind = 'upsert_user' and status = 'sent') then continue; end if;
   if e.confirmed_validity_revision = e.desired_validity_revision and e.validity_confirmed_at is not null then continue; end if;
   update public.biometric_device_commands set command_text = app.biometric_validity_text(e.enrollment_id, w.start_date, w.end_date, v_name),
     validity_start_date = w.start_date, validity_end_date = w.end_date, validity_revision = e.desired_validity_revision,
     device_name = v_name, expires_at = now() + interval '30 days'
     where device_enrollment_id = e.id and kind = 'set_validity' and status = 'queued';
   if found then v_done := v_done + 1; continue; end if;
   if exists (select 1 from public.biometric_device_commands where device_enrollment_id = e.id and kind = 'set_validity'
       and validity_revision = e.desired_validity_revision and (status = 'sent' or (status in ('failed', 'expired') and completed_at > now() - interval '30 seconds'))) then continue; end if;
   insert into public.biometric_device_commands(organization_id, integration_id, device_serial, device_enrollment_id, kind, enrollment_id, member_id, command_text, requested_by, expires_at,
     validity_start_date, validity_end_date, validity_revision, device_name)
     values (e.organization_id, e.integration_id, e.device_serial, e.id, 'set_validity', e.enrollment_id, m.id,
       app.biometric_validity_text(e.enrollment_id, w.start_date, w.end_date, v_name), auth.uid(), now() + interval '30 days', w.start_date, w.end_date, e.desired_validity_revision, v_name)
     on conflict (integration_id, device_serial, (coalesce(enrollment_id, ''))) where kind = 'set_validity' and status = 'queued' do nothing;
   v_done := v_done + 1;
 end loop;
 return v_done;
end $$;

-- The command guard rebuilds a set_validity row's text on insert; it must carry the name too.
create or replace function app.biometric_command_identity_guard()
returns trigger language plpgsql security definer set search_path = public, app, pg_temp as $$
declare v_identity public.biometric_device_enrollments%rowtype; w record; v_name text;
begin
  if new.kind in ('info', 'sync_users') then return new; end if;
  select e.* into v_identity from public.biometric_device_enrollments e
    join public.biometric_devices d on d.id = e.device_id and d.serial = new.device_serial
   where e.organization_id = new.organization_id and e.integration_id = new.integration_id
     and e.enrollment_id = new.enrollment_id and e.member_id = new.member_id
     and (e.enabled or new.kind in ('delete_user', 'delete_authorization'))
     and d.status = 'active';
  if not found or (new.device_enrollment_id is not null and new.device_enrollment_id <> v_identity.id) then
    raise exception 'Confirm this member''s ID on this device before sending a command.' using errcode = '22023';
  end if;
  new.device_enrollment_id := v_identity.id;
  if app.biometric_inventory_ready(v_identity.device_id) then
    select r.completed_at, r.command_id into new.inventory_verified_at, new.inventory_read_command_id
      from app.biometric_inventory_reads r where r.device_id = v_identity.device_id;
  end if;
  if new.kind in ('upsert_user', 'set_validity') then
    if new.kind = 'upsert_user' and v_identity.is_present then
      raise exception 'This user already exists. Update access without replacing their saved details.' using errcode = '22023';
    end if;
    select * into w from app.member_door_window(new.member_id);
    v_name := case when new.kind = 'set_validity' then app.biometric_member_device_name(v_identity.device_id, new.member_id) end;
    update public.biometric_device_enrollments set desired_valid_from = w.start_date, desired_valid_until = w.end_date,
      desired_validity_revision = desired_validity_revision + case
        when desired_valid_from is distinct from w.start_date or desired_valid_until is distinct from w.end_date or desired_validity_revision = 0 then 1
        when v_name is not null and desired_name is distinct from v_name then 1
        else 0 end,
      desired_name = coalesce(v_name, desired_name),
      validity_evaluated_at = clock_timestamp() where id = v_identity.id returning * into v_identity;
    new.validity_start_date := w.start_date; new.validity_end_date := w.end_date; new.validity_revision := v_identity.desired_validity_revision;
    if new.kind = 'set_validity' then
      new.device_name := v_name;
      new.command_text := app.biometric_validity_text(new.enrollment_id, w.start_date, w.end_date, v_name);
    end if;
  end if;
  return new;
end $$;

-- Record what the device was told once it says the update worked.
create or replace function app.biometric_name_confirm()
returns trigger language plpgsql security definer set search_path = public, app, pg_temp as $$
begin
  update public.biometric_device_enrollments set confirmed_name = new.device_name
    where id = new.device_enrollment_id;
  return null;
end $$;
drop trigger if exists biometric_name_confirm on public.biometric_device_commands;
create trigger biometric_name_confirm after update of status on public.biometric_device_commands
  for each row when (new.status = 'succeeded' and old.status is distinct from 'succeeded'
                     and new.kind = 'set_validity' and new.device_name is not null)
  execute function app.biometric_name_confirm();

-- Editing a member's name in MyFitDesk queues the update. Failure here must never block the edit;
-- the reconciliation at the device's next poll queues it again.
create or replace function app.biometric_member_name_sync()
returns trigger language plpgsql security definer set search_path = public, app, pg_temp as $$
begin
  if new.deleted_at is null and (new.first_name is distinct from old.first_name or new.last_name is distinct from old.last_name) then
    begin perform app.queue_member_validity(new.id);
    exception when others then raise warning 'Device name update pending; reconciliation will retry.'; end;
  end if;
  return null;
end $$;
drop trigger if exists biometric_member_name_sync on public.members;
create trigger biometric_member_name_sync after update of first_name, last_name on public.members
  for each row execute function app.biometric_member_name_sync();

do $permissions$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app' and p.proname in ('biometric_name_for_device', 'biometric_member_device_name', 'biometric_validity_text',
    'queue_member_validity', 'biometric_command_identity_guard', 'biometric_name_confirm', 'biometric_member_name_sync')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role', f.signature); end loop;
end $permissions$;


-- ==================== 0150_card_enrollment_letter_ids.sql ====================
-- 0150: RFID card enrollment works for letter device IDs, and shares the face/fingerprint identity rules.
-- Requires 0141, 0142 and 0144.
--
-- 0142 made a member's device ID their member code (e.g. GS80083A), but 0141's queue_card_enrollment
-- only accepted 1-9 digit IDs, so every new member was refused with "Link a MyFitDesk-created device
-- ID before scanning a card." Face and fingerprint accept the full ID shape. This brings the card
-- function in line with queue_biometric_command (0144):
--   * the ID shape is the one every other command uses;
--   * an identity that was removed from the device is re-enabled (same rule as 0144) instead of refused;
--   * enrollment waits while a removal from the device is still finishing;
--   * each way of refusing has its own message, so the cause is visible on the screen.
-- Only the function body changes. Grants are unchanged.

create or replace function public.queue_card_enrollment(p_device_id uuid,p_member_id uuid)
returns uuid language plpgsql security definer set search_path=public,app,pg_temp as $$
declare
  v_dev public.biometric_devices%rowtype;
  v_member public.members%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
  v_old public.biometric_device_commands%rowtype;
  v_command_id uuid;
begin
  select * into v_dev from public.biometric_devices where id=p_device_id and status='active';
  if not found then raise exception 'That device is unavailable.' using errcode='P0002'; end if;
  if v_dev.push_dialect<>'acc' then
    raise exception 'Remote RFID card scanning needs an access-control device.' using errcode='22023';
  end if;
  if v_dev.writes_quarantined_at is not null then
    raise exception 'Device updates are paused for review.' using errcode='22023';
  end if;
  if auth.uid() is null or not (v_dev.organization_id=any(app.current_user_org_ids()))
    or not app.is_owner_or_staff(v_dev.organization_id) or not app.smart_access_active(v_dev.organization_id)
    or (not app.is_owner(v_dev.organization_id) and not (v_dev.branch_id=any(app.current_user_branch_ids()))) then
    raise exception 'You cannot enroll cards on this device.' using errcode='42501';
  end if;
  select * into v_member from public.members where id=p_member_id and organization_id=v_dev.organization_id and deleted_at is null;
  if not found or not (v_member.branch_id=any(app.current_user_branch_ids())) then
    raise exception 'You cannot enroll this member.' using errcode='42501';
  end if;
  if not app.biometric_inventory_ready(v_dev.id) then
    raise exception 'MyFitDesk is reading the complete user list on this device.' using errcode='55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('essl-claim:'||v_dev.serial,0));
  perform pg_advisory_xact_lock(hashtextextended('essl-identity:'||v_dev.id::text,0));
  select * into v_identity from public.biometric_device_enrollments
    where device_id=v_dev.id and member_id=p_member_id for update;
  if not found then
    -- Reuse the established allocator and read-before-write user creation.
    perform public.queue_biometric_command('upsert_user',v_dev.id,p_member_id,0);
    select * into v_identity from public.biometric_device_enrollments
      where device_id=v_dev.id and member_id=p_member_id for update;
    if not found then
      raise exception 'MyFitDesk could not reserve a device ID for this member. Try again.' using errcode='22023';
    end if;
  end if;

  if exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=v_identity.id
      and c.kind in('delete_user','delete_authorization') and c.status in('queued','sent'))
    or exists(select 1 from app.biometric_removal_checks where device_id=v_dev.id and status in('awaiting_result','awaiting_read')) then
    raise exception 'Device removal is still finishing. Wait for confirmation before enrolling again.' using errcode='22023';
  end if;
  -- Same rule as 0144: a person MyFitDesk removed from this device (and nobody else now holds the ID) may be enrolled again.
  if not v_identity.enabled and not v_identity.is_present and v_identity.disabled_reason in('removed','missing')
    and v_dev.branch_id=v_member.branch_id
    and not exists(select 1 from public.biometric_device_users where device_serial=v_dev.serial
      and integration_id=v_dev.integration_id and enrollment_id=v_identity.enrollment_id) then
    update public.biometric_device_enrollments set enabled=true,source='allocated',disabled_reason=null,
      validity_confirmed_at=null,confirmed_validity_revision=0 where id=v_identity.id returning * into v_identity;
  end if;
  if not v_identity.enabled then
    raise exception 'Link this member to this device again before enrolling.' using errcode='22023';
  end if;
  if v_identity.source<>'allocated' then
    raise exception 'Link a MyFitDesk-created device ID before scanning a card.' using errcode='22023';
  end if;
  if v_identity.enrollment_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$' then
    raise exception 'This device ID cannot be used for a card scan.' using errcode='22023';
  end if;
  if not v_identity.is_present and not exists(
    select 1 from public.biometric_device_commands where device_enrollment_id=v_identity.id
      and kind='upsert_user' and status in('queued','sent')) then
    perform public.queue_biometric_command('upsert_user',v_dev.id,p_member_id,0);
  end if;

  select * into v_old from public.biometric_device_commands
    where device_enrollment_id=v_identity.id and kind='enroll_card' and status in('queued','sent')
    order by created_at desc limit 1 for update;
  if found then
    if v_old.status='queued' or v_old.sent_at >= clock_timestamp()-interval '2 minutes' then
      raise exception 'That card scan is already waiting for the device.' using errcode='23505';
    end if;
    update public.biometric_device_commands set status='failed',completed_at=clock_timestamp(),
      result_detail='The device did not finish the card scan within two minutes. Retried by the user.'
      where id=v_old.id;
    perform app.biometric_set_device_credential(v_dev.id,v_identity.enrollment_id,'card','failed');
  end if;

  insert into public.biometric_device_commands
    (organization_id,integration_id,device_serial,kind,enrollment_id,member_id,command_text,requested_by)
  values (v_dev.organization_id,v_dev.integration_id,v_dev.serial,'enroll_card',v_identity.enrollment_id,p_member_id,
    'ENROLL_INFO TYPE=0'||E'\tPIN='||v_identity.enrollment_id||E'\tRETRY=3\tMODE=1',auth.uid())
  returning id into v_command_id;
  perform app.biometric_set_device_credential(v_dev.id,v_identity.enrollment_id,'card','pending');
  return v_command_id;
end;
$$;

revoke all on function public.queue_card_enrollment(uuid,uuid) from public,anon;
grant execute on function public.queue_card_enrollment(uuid,uuid) to authenticated;


-- ==================== 0151_fingerprint_busy_retry.sql ====================
-- 0151: a fingerprint enrolment the device refuses as busy (-12) is asked again automatically, like a face.
-- Requires 0139 (the current app.complete_biometric_command_before_install).
--
-- Seen on dev 28 Oct: a first fingerprint scan sent right after a new member was created and authorized
-- came back Return=-12 within a second (17:33, 18:07 IST). The face path has re-queued -12 since 0131;
-- the fingerprint path marked the scan failed, so staff had to press Retry. Now both re-queue at the
-- next check-in (a few seconds), up to 4 tries in all, and fingerprint failures get plain-language
-- details like faces do. Only this function body changes. Grants are unchanged.
-- Copied from the live dev definition on 28 Oct, not from an older migration file.

create or replace function app.complete_biometric_command_before_install(p_serial text, p_device_cmd_id bigint, p_return_code integer, p_detail text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_cmd public.biometric_device_commands%rowtype;
  v_ok boolean;
  v_credential text;
  v_detail text := p_detail;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into v_cmd from public.biometric_device_commands
   where device_serial = v_serial and organization_id = v_dev.organization_id and device_cmd_id = p_device_cmd_id
   for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  if v_cmd.status <> 'sent' then
    -- A repeat report, or one that arrived after the command expired.
    return jsonb_build_object('found', true, 'status', v_cmd.status, 'changed', false);
  end if;

  -- A read answers with how many rows it found (0 or more); everything else answers 0 for success.
  v_ok := case when v_cmd.kind in ('sync_users', 'query_user') then p_return_code >= 0 else p_return_code = 0 end;

  -- A face or fingerprint enrolment the device refused because it was still busy (it had only just
  -- reconnected, or was still applying the user it was given a moment ago) is simply asked again at
  -- the next check-in, a few seconds later, up to 4 tries in all. Fingerprint was left out until 0151,
  -- so the first scan after a new member was created often failed with -12 and needed a manual retry.
  if v_cmd.kind in ('enroll_face', 'enroll_fingerprint') and p_return_code = -12 and v_cmd.attempts < 4 then
    update public.biometric_device_commands
       set status = 'queued', sent_at = null, result_code = p_return_code,
           result_detail = 'The device was busy; trying again.'
     where id = v_cmd.id;
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, app.biometric_credential_of(v_cmd.kind), 'pending');
    return jsonb_build_object('found', true, 'status', 'queued', 'changed', true);
  end if;

  if v_cmd.kind = 'enroll_fingerprint' and not v_ok then
    v_detail := coalesce(
      case p_return_code
        when 5 then 'This fingerprint is already on the device under another ID.'
        when 6 then 'No finger was placed in time. Ask the member to place their finger and try again.'
        when -12 then 'The device was busy. Try again in a moment.'
      end,
      p_detail);
  end if;

  if v_cmd.kind = 'enroll_face' and not v_ok then
    v_detail := coalesce(
      case p_return_code
        when 5 then 'This face is already on the device under another ID.'
        when 6 then 'Nobody presented a face in time. Ask the member to look at the device and try again.'
        when -12 then 'The device was busy. Try again in a moment.'
      end,
      p_detail);
  end if;

  update public.biometric_device_commands
     set status = case when v_ok then 'succeeded' else 'failed' end,
         result_code = p_return_code,
         result_detail = left(v_detail, 1000),
         completed_at = now()
   where id = v_cmd.id;

  v_credential := app.biometric_credential_of(v_cmd.kind);
  if v_credential is not null then
    perform app.biometric_set_device_credential(v_dev.id, v_cmd.enrollment_id, v_credential,
      case when v_ok then 'enrolled' else 'failed' end, v_ok);
  end if;
  if v_ok and v_cmd.kind = 'upsert_user' then
    update public.biometric_device_enrollments set is_present=true
      where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
    insert into public.biometric_device_users (organization_id, integration_id, device_serial, enrollment_id)
    values (v_cmd.organization_id, v_cmd.integration_id, v_serial, v_cmd.enrollment_id)
    on conflict (integration_id, device_serial, enrollment_id) do update set confirmed_at = now();
  end if;

  -- The device no longer holds this ID. Once no device does, the biometrics are gone too. The ID
  -- itself stays with the member.
  if v_ok and v_cmd.kind = 'delete_user' then
    delete from public.biometric_device_users
     where integration_id = v_cmd.integration_id and device_serial = v_serial and enrollment_id = v_cmd.enrollment_id;
    update public.biometric_device_enrollments
       set is_present=false,face_status='none',face_enrolled_at=null,face_retry_failed_at=null,
           fingerprint_status='none',fingerprint_enrolled_at=null,fingerprint_retry_failed_at=null,
           card_status='none',card_enrolled_at=null
     where id=v_cmd.device_enrollment_id and device_id=v_dev.id and member_id=v_cmd.member_id;
  end if;

  -- The users arrive in uploads BEFORE the device reports the command done, so by now the
  -- ledger holds them: the device's list has been read.
  if v_ok and v_cmd.kind = 'sync_users' then
    v_ok:=app.finish_biometric_inventory_read(v_cmd.id,p_return_code);
    if not v_ok then
      update public.biometric_device_commands set status='failed',result_detail='The complete device user list was not saved. MyFitDesk will read it again.' where id=v_cmd.id;
    end if;
  end if;
  if not v_ok and v_cmd.kind='upsert_user' then
    update public.biometric_device_commands set status='cancelled',completed_at=now(),result_detail='The device did not finish creating the user.'
      where device_enrollment_id=v_cmd.device_enrollment_id and status='queued' and kind in ('authorize_user','enroll_face','enroll_fingerprint','set_validity');
    perform app.biometric_revert_device_credential(v_dev.id,v_cmd.enrollment_id,'face');
    perform app.biometric_revert_device_credential(v_dev.id,v_cmd.enrollment_id,'fingerprint');
  end if;
  if v_cmd.kind in ('upsert_user','delete_user') then
    perform app.invalidate_biometric_inventory(v_dev.id,case when v_ok then v_cmd.id end);
  end if;

  return jsonb_build_object('found', true, 'status', case when v_ok then 'succeeded' else 'failed' end, 'changed', true);
end;
$$;


-- ==================== 0152_combined_new_member_reply.sql ====================
-- 0152: a new member's user creation, door permission and scan can go to the device in ONE reply.
-- Requires 0151 (and so everything claim_next_biometric_command already needs).
--
-- Today each command waits for its own device check-in: the device runs it, reports, pauses
-- RequestDelay (2 s) and asks again. A new member needs three (upsert_user, authorize_user, then the
-- scan), so the scan prompt shows 6-11 s after the click (measured on dev 28 Oct). The ADMS protocol
-- lets one reply carry several C:<id>:<command> lines, but this firmware has never been given more
-- than one, so this is OFF everywhere and only turns on:
--   * for ONE member on ONE device, while a row in app.biometric_batch_trials is unexpired and has no
--     outcome yet (armed by supabase/apply/0152_arm_batch_trial.sql), or
--   * for a device whose exact firmware has been accepted (batch_commands_verified_at), set by hand
--     only after the trial has passed on the real device.
--
-- What is combined, and only this: when the claimed command is a new member's upsert_user, that
-- member's queued authorize_user and ONE enroll_face/enroll_fingerprint are sent with it, in that
-- order, and only when the upsert's own claim just verified the device user list for them
-- (inventory_verified_at is set by claim_next_biometric_command). Every other command is unchanged.
--
-- If the device runs only the first line: once the upsert has answered (or lapsed) and the door
-- permission is still unanswered 20 s after the reply, the unanswered lines go back into the ordinary
-- queue, one at a time as before, and the trial is marked 'ignored' so it is not tried again.

alter table public.biometric_device_commands
  add column if not exists batch_lead_id uuid references public.biometric_device_commands(id) on delete set null;
create index if not exists biometric_device_commands_batch_lead_idx
  on public.biometric_device_commands(batch_lead_id) where batch_lead_id is not null;

alter table public.biometric_devices
  add column if not exists batch_commands_firmware text,
  add column if not exists batch_commands_verified_at timestamptz;

create table if not exists app.biometric_batch_trials (
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  firmware text not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  used_at timestamptz,
  outcome text check (outcome in ('ignored')),
  outcome_at timestamptz,
  primary key (device_id, member_id)
);
alter table app.biometric_batch_trials enable row level security;
revoke all on app.biometric_batch_trials from public, anon, authenticated;

create or replace function app.biometric_batch_allowed(p_device uuid, p_member uuid)
returns boolean language sql stable security definer set search_path = public, app, pg_temp as $$
  select exists(select 1 from public.biometric_devices d
    where d.id = p_device and d.status = 'active' and d.push_dialect = 'acc' and d.writes_quarantined_at is null
      and nullif(d.firmware, '') is not null
      and ((d.batch_commands_verified_at is not null and d.batch_commands_firmware = d.firmware)
        or exists(select 1 from app.biometric_batch_trials t where t.device_id = d.id and t.member_id = p_member
          and t.firmware = d.firmware and t.outcome is null and t.expires_at > clock_timestamp())));
$$;

create or replace function public.claim_biometric_command_batch(p_serial text)
returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_lead jsonb;
  v_cmd public.biometric_device_commands%rowtype;
  v_next public.biometric_device_commands%rowtype;
  v_batch jsonb := '[]'::jsonb;
  v_has_scan boolean := false;
  v_r record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if found then
    -- The same lock claim_next_biometric_command takes (advisory locks are re-entrant in a session).
    perform pg_advisory_xact_lock(hashtextextended('essl-claim:' || v_serial, 0));

    -- A combined reply the device did not run in full: put its unanswered lines back in the queue.
    for v_r in
      select l.id as lead_id, l.device_enrollment_id, l.status = 'succeeded' as user_created
        from public.biometric_device_commands l
       where l.device_serial = v_serial and l.organization_id = v_dev.organization_id
         and l.kind = 'upsert_user' and l.status <> 'sent'
         and exists(select 1 from public.biometric_device_commands s
                     where s.batch_lead_id = l.id and s.kind = 'authorize_user' and s.status = 'sent'
                       and s.sent_at < clock_timestamp() - interval '20 seconds')
    loop
      -- The user exists: send the rest one at a time, as before. It does not: they cannot succeed,
      -- so they are cancelled, exactly as complete_biometric_command cancels queued ones.
      for v_next in
        update public.biometric_device_commands s
           set status = case when v_r.user_created then 'queued' else 'cancelled' end,
               sent_at = case when v_r.user_created then null else s.sent_at end,
               completed_at = case when v_r.user_created then null else now() end,
               batch_lead_id = case when v_r.user_created then null else s.batch_lead_id end,
               result_detail = case when v_r.user_created
                 then 'The device did not run this from a combined reply; sending it on its own.'
                 else 'The device did not finish creating the user.' end
         where s.batch_lead_id = v_r.lead_id and s.status = 'sent' and s.result_code is null
           and s.capture_completed_at is null and s.handback_authorized_at is null
        returning s.*
      loop
        if app.biometric_credential_of(v_next.kind) is null then
          null;
        elsif v_r.user_created then
          perform app.biometric_set_device_credential(v_dev.id, v_next.enrollment_id,
            app.biometric_credential_of(v_next.kind), 'pending');
        else
          perform app.biometric_revert_device_credential(v_dev.id, v_next.enrollment_id,
            app.biometric_credential_of(v_next.kind));
        end if;
      end loop;
      update app.biometric_batch_trials t set outcome = 'ignored', outcome_at = clock_timestamp()
        from public.biometric_device_enrollments e
       where e.id = v_r.device_enrollment_id and t.device_id = e.device_id and t.member_id = e.member_id
         and t.outcome is null;
    end loop;
  end if;

  v_lead := public.claim_next_biometric_command(p_serial);
  if v_lead is null or v_dev.id is null then
    return v_lead;
  end if;
  select * into v_cmd from public.biometric_device_commands where id = (v_lead->>'id')::uuid;
  if v_cmd.kind <> 'upsert_user' or not app.biometric_batch_allowed(v_dev.id, v_cmd.member_id) then
    return v_lead;
  end if;

  for v_next in
    select * from public.biometric_device_commands s
     where s.device_enrollment_id = v_cmd.device_enrollment_id and s.device_serial = v_serial
       and s.organization_id = v_dev.organization_id and s.integration_id = v_cmd.integration_id
       and s.member_id = v_cmd.member_id and s.enrollment_id = v_cmd.enrollment_id
       and s.status = 'queued' and s.kind in ('authorize_user', 'enroll_face', 'enroll_fingerprint')
       and s.inventory_verified_at is not null
     order by case s.kind when 'authorize_user' then 0 else 1 end, s.created_at, s.device_cmd_id
     for update skip locked
  loop
    continue when v_next.kind <> 'authorize_user' and v_has_scan;  -- one scan per reply
    update public.biometric_device_commands
       set status = 'sent', sent_at = now(), attempts = attempts + 1, batch_lead_id = v_cmd.id
     where id = v_next.id;
    if app.biometric_credential_of(v_next.kind) is not null then
      v_has_scan := true;
      perform app.biometric_set_device_credential(v_dev.id, v_next.enrollment_id,
        app.biometric_credential_of(v_next.kind), 'awaiting_device');
    end if;
    v_batch := v_batch || jsonb_build_array(jsonb_build_object('id', v_next.id,
      'device_cmd_id', v_next.device_cmd_id, 'command', v_next.command_text, 'kind', v_next.kind));
  end loop;

  if jsonb_array_length(v_batch) > 0 then
    update app.biometric_batch_trials set used_at = coalesce(used_at, clock_timestamp())
     where device_id = v_dev.id and member_id = v_cmd.member_id;
  end if;
  return v_lead || jsonb_build_object('batch', v_batch);
end $$;

revoke all on function app.biometric_batch_allowed(uuid, uuid) from public, anon, authenticated;
revoke all on function public.claim_biometric_command_batch(text) from public, anon, authenticated;
grant execute on function app.biometric_batch_allowed(uuid, uuid) to service_role;
grant execute on function public.claim_biometric_command_batch(text) to service_role;


-- ==================== 0153_device_offline_signal.sql ====================
-- 0153: a door device shows as offline within seconds of going quiet, and as connected again
-- as soon as it checks in.
--
-- Until now "connected" meant "the app recorded a check-in in the last 3 minutes". The relay
-- (workers/essl-relay) answers a device's routine pings itself and tells the app only once a
-- minute, so an unplugged device kept showing "Connected" for up to 3 minutes. The relay now
-- also notices silence (about 12 seconds) and tells the app once, which lands here.
--
-- The rule becomes: a device is connected when its last check-in is under 3 minutes old AND the
-- relay has not reported it silent since. A check-in clears the report, so a returning device is
-- connected at once. If the relay's report is ever lost, the old 3-minute rule still applies, so
-- this can only make "offline" appear sooner, never hide a dead device.
--
-- Needs 0121 (biometric_devices, biometric_device_checkin) and 0122 (list_member_devices).

alter table public.biometric_devices
  add column if not exists offline_reported_at timestamptz;

comment on column public.biometric_devices.offline_reported_at is
  'When the relay told the app this device had gone silent. Cleared by the next check-in.';

-- ---------------------------------------------------------------------------
-- The relay's report. Service role only (the /iclock receiver calls it after verifying the
-- relay's signature). A device that checked in within the last 5 seconds is ignored: the report
-- was decided before that check-in and is stale (the device came back while it was in flight).
-- ---------------------------------------------------------------------------
create or replace function public.biometric_device_report_offline(p_serial text)
returns boolean
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_marked boolean := false;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_serial !~ '^[A-Z0-9_-]{1,64}$' then
    raise exception 'Invalid device serial' using errcode = '22023';
  end if;

  update public.biometric_devices
     set offline_reported_at = now()
   where serial = v_serial
     and (last_seen_at is null or last_seen_at < now() - interval '5 seconds');
  v_marked := found;
  return v_marked;
end;
$$;

revoke execute on function public.biometric_device_report_offline(text) from public, anon, authenticated;
grant execute on function public.biometric_device_report_offline(text) to service_role;

-- ---------------------------------------------------------------------------
-- A check-in from a device the relay had reported silent always counts as a heartbeat (it is
-- recorded even when the last one is under a minute old) and clears the report.
-- Everything else in this function is unchanged from 0121.
-- ---------------------------------------------------------------------------
create or replace function public.biometric_device_checkin(
  p_serial text,
  p_firmware text default null,
  p_advance_coverage boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_firmware text := nullif(left(btrim(coalesce(p_firmware, '')), 80), '');
  v_dev public.biometric_devices%rowtype;
  v_tz text;
  v_active boolean;
  v_heartbeat boolean;
  v_advance boolean;
  v_min timestamptz;
  v_current timestamptz;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_serial !~ '^[A-Z0-9_-]{1,64}$' then
    raise exception 'Invalid device serial' using errcode = '22023';
  end if;

  select * into v_dev from public.biometric_devices where serial = v_serial;

  if not found then
    update public.biometric_unclaimed_devices
       set last_seen_at = now(), firmware = coalesce(v_firmware, firmware)
     where serial = v_serial and last_seen_at < now() - interval '1 minute';
    if not found
       and not exists (select 1 from public.biometric_unclaimed_devices where serial = v_serial)
       and (select count(*) from public.biometric_unclaimed_devices) < 500 then
      insert into public.biometric_unclaimed_devices (serial, firmware)
      values (v_serial, v_firmware)
      on conflict (serial) do nothing;
    end if;
    return jsonb_build_object('linked', false);
  end if;

  v_active := v_dev.status = 'active' and app.smart_access_active(v_dev.organization_id);
  select b.timezone into v_tz from public.branches b where b.id = v_dev.branch_id;

  v_heartbeat := v_dev.last_seen_at is null
              or v_dev.last_seen_at < now() - interval '1 minute'
              or v_dev.offline_reported_at is not null
              or (v_firmware is not null and v_firmware is distinct from v_dev.firmware);
  v_advance := p_advance_coverage and v_active
           and (v_dev.covered_until is null or v_dev.covered_until < now() - interval '3 minutes');

  if v_heartbeat or v_advance then
    update public.biometric_devices
       set first_seen_at = coalesce(first_seen_at, now()),
           last_seen_at = case when v_heartbeat then now() else last_seen_at end,
           offline_reported_at = case when v_heartbeat then null else offline_reported_at end,
           firmware = coalesce(v_firmware, firmware),
           covered_until = case
             when v_advance then greatest(coalesce(covered_until, '-infinity'::timestamptz), now() - interval '2 minutes')
             else covered_until
           end
     where id = v_dev.id;
  end if;

  if v_advance then
    -- A device that has never reported coverage holds the gym-wide value back.
    select min(coalesce(d.covered_until, '-infinity'::timestamptz)) into v_min
      from public.biometric_devices d
     where d.integration_id = v_dev.integration_id and d.status = 'active';
    select i.last_successful_sync_at into v_current
      from public.biometric_integrations i where i.id = v_dev.integration_id;
    if v_min is not null and v_min > '-infinity'::timestamptz
       and (v_current is null or v_min > v_current + interval '10 minutes') then
      update public.biometric_integrations
         set last_successful_sync_at = least(v_min, now())
       where id = v_dev.integration_id;
    end if;
  end if;

  return jsonb_build_object(
    'linked', true,
    'device_id', v_dev.id,
    'organization_id', v_dev.organization_id,
    'integration_id', v_dev.integration_id,
    'branch_id', v_dev.branch_id,
    'timezone', coalesce(v_tz, 'Asia/Kolkata'),
    'status', v_dev.status,
    'active', v_active
  );
end;
$$;

revoke execute on function public.biometric_device_checkin(text, text, boolean) from public, anon, authenticated;
grant execute on function public.biometric_device_checkin(text, text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- "online" now also respects the relay's report. Otherwise identical to 0122.
-- ---------------------------------------------------------------------------
create or replace function public.list_member_devices(p_member_id uuid)
returns table (id uuid, label text, branch_name text, same_branch boolean, online boolean)
language plpgsql
stable
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
begin
  select * into v_member from public.members where members.id = p_member_id;
  if not found or v_member.deleted_at is not null then
    return;
  end if;
  if auth.uid() is null
     or not (v_member.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_member.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids()))
     or not app.smart_access_active(v_member.organization_id) then
    return;
  end if;
  return query
  select d.id,
         coalesce(d.label, 'Device ' || right(d.serial, 4)),
         b.name,
         d.branch_id = v_member.branch_id,
         coalesce(d.last_seen_at > now() - interval '3 minutes' and d.offline_reported_at is null, false)
    from public.biometric_devices d
    join public.branches b on b.id = d.branch_id
   where d.organization_id = v_member.organization_id
     and d.status = 'active'
     and (app.is_owner(d.organization_id) or d.branch_id = any (app.current_user_branch_ids()))
   order by (d.branch_id = v_member.branch_id) desc, d.created_at;
end;
$$;

revoke execute on function public.list_member_devices(uuid) from public, anon;
grant execute on function public.list_member_devices(uuid) to authenticated;


-- ==================== 0154_background_device_inventory.sql ====================
-- 0154: keep MyFitDesk's copy of the door device's users fresh in the background, so enrolling a
-- member never waits for a read.
--
-- The copy already exists: biometric_device_users, app.biometric_inventory_reads (one row per device,
-- looked up by its primary key) and biometric_devices.users_synced_at. Enrollment only ever asked
-- "is that copy recent and complete?", and the answer was no after 5 minutes, so almost every
-- enrollment sent a fresh read first (3 to 6 seconds on the device plus waiting for the next check-in).
--
--  1. A complete read now counts as current for 1 hour (was 5 minutes). Every caller of
--     app.biometric_inventory_ready gets the new window: enrollment, card enrollment, dispatch and the
--     identity guard.
--  2. app.refresh_biometric_inventories() queues a read for any device that is online, has nothing
--     else queued or being sent, and was last read more than 30 minutes ago. A pg_cron job runs it
--     every 10 minutes, so in practice the copy is never more than about 40 minutes old and the
--     1-hour window is never reached while the device is connected.
--
-- Why a longer window is acceptable: MyFitDesk device IDs are member codes (migration 0142, for
-- example GS88712A), unique per gym by index, so a new member cannot take a number someone already
-- holds on the device. People added on the device by hand are still learned from its operation log.
-- A read already in flight still makes the copy "not ready" (unchanged), so nothing is written
-- against a half-read list.
--
-- Safe to run more than once. Needs 0135 (the inventory tables) and 0153.

create or replace function app.biometric_inventory_ready(p_device uuid)
returns boolean
language sql
stable
security definer
set search_path = public, app, pg_temp
as $$
  select exists(select 1 from public.biometric_devices d join app.biometric_inventory_reads r on r.device_id=d.id
    where d.id=p_device and d.status='active' and r.status='complete'
      and d.users_synced_at is not null and d.users_synced_at>=now()-interval '1 hour'
      and r.completed_at=d.users_synced_at and r.received_count=r.expected_count
      and not exists(select 1 from public.biometric_device_commands c where c.device_serial=d.serial
        and c.integration_id=d.integration_id and c.kind='sync_users' and c.status in ('queued','sent')));
$$;

create or replace function app.refresh_biometric_inventories()
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_dev record;
  v_queued integer := 0;
begin
  for v_dev in
    select d.id from public.biometric_devices d
     where d.status = 'active'
       and d.push_dialect is not null
       and d.offline_reported_at is null
       and d.last_seen_at >= now() - interval '3 minutes'
       and (d.users_synced_at is null or d.users_synced_at < now() - interval '30 minutes')
       and app.smart_access_active(d.organization_id)
       -- Idle only: never hold up a command someone is waiting for.
       and not exists (select 1 from public.biometric_device_commands c
                        where c.device_serial = d.serial and c.integration_id = d.integration_id
                          and c.status in ('queued', 'sent'))
  loop
    if app.ensure_biometric_inventory_read(v_dev.id) is not null then
      v_queued := v_queued + 1;
    end if;
  end loop;
  return v_queued;
end $$;

-- Both revokes: PUBLIC alone is not enough on Supabase (default privileges grant anon directly).
revoke all on function app.refresh_biometric_inventories() from public, anon, authenticated;
grant execute on function app.refresh_biometric_inventories() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'refresh-biometric-inventories';
    perform cron.schedule('refresh-biometric-inventories', '*/10 * * * *', 'select app.refresh_biometric_inventories()');
  else
    raise notice 'pg_cron is not installed here, so the background refresh is not scheduled.';
  end if;
end $$;


-- ==================== self-test: the new triggers on live tables ====================
do $$
declare v_member uuid; v_sub uuid;
begin
  select id into v_member from public.members where deleted_at is null order by created_at limit 1;
  if v_member is not null then
    update public.members set first_name = first_name where id = v_member;           -- name-sync trigger (0149)
    update public.members set deleted_at = now(), status = 'left' where id = v_member; -- archive trigger (0130)
  end if;
  select id into v_sub from public.member_subscriptions order by created_at limit 1;
  if v_sub is not null then
    update public.member_subscriptions set end_date = end_date where id = v_sub;      -- validity-sync trigger (0132)
  end if;
  raise exception 'DRY RUN OK: every migration ran and the member and membership triggers fired without error. NOTHING WAS SAVED. This message is an intentional error that rolls everything back.';
end $$;
