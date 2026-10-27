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
