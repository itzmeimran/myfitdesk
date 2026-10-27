-- DEV ONLY (pgedlnxuuelmtpmbkdwm): one already-enrolled fingerprint re-enroll.
-- Arm only after the owner confirms GS96938A's saved finger verifies and is
-- ready at the idle terminal to time the new request. The pause remains active.
do $$
declare
  v_device public.biometric_devices%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
begin
  select * into strict v_device from public.biometric_devices
    where serial='NYU7252101091' and firmware='ZAM70-NF24HA-Ver3.3.11'
      and status='active' and fingerprint_enrollment_paused_at is not null
    for update;
  select * into strict v_identity from public.biometric_device_enrollments
    where device_id=v_device.id and enrollment_id='GS96938A'
      and enabled and is_present and member_id is not null
      and fingerprint_status='enrolled' and fingerprint_enrolled_at is not null;
  if exists (
    select 1 from public.biometric_device_commands
    where device_serial=v_device.serial and status in ('queued','sent')
      and kind in ('enroll_face','enroll_fingerprint','enroll_card')
  ) then
    raise exception 'Finish the current biometric enrollment first.';
  end if;
  delete from app.biometric_fingerprint_trials
    where device_id=v_device.id and consumed_at is null and expires_at<=now();
  if exists (
    select 1 from app.biometric_fingerprint_trials
    where device_id=v_device.id and consumed_at is null and expires_at>now()
  ) then
    raise exception 'Another fingerprint trial is active.';
  end if;
  insert into app.biometric_fingerprint_trials(
    device_id,member_id,enrollment_id,firmware,expires_at
  ) values (
    v_device.id,v_identity.member_id,v_identity.enrollment_id,v_device.firmware,
    clock_timestamp()+interval '10 minutes'
  );
end;
$$;
