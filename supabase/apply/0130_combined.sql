begin;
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

commit;
