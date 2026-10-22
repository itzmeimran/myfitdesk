begin;
-- ═══════════════════════════════════════════════════════════════════════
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

notify pgrst, 'reload schema';
commit;
