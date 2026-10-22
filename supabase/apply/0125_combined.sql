begin;
-- ═══════════════════════════════════════════════════════════════════════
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

notify pgrst, 'reload schema';
commit;
