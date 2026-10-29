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
