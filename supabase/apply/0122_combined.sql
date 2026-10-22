begin;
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

notify pgrst, 'reload schema';
commit;
