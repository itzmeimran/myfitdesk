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
