begin;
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

commit;
