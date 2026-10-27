-- DEV ONLY (pgedlnxuuelmtpmbkdwm), after applying 0146 and recording PIN 148's
-- baseline face behavior. The owner confirmed PIN 148 has face only.
-- This one-command trial can prove face preservation, not preservation of
-- fingerprint/card/password. Keep the general firmware gate closed afterward
-- until those methods are tested on another enrolled user.
-- Arms one queued date write.
-- The terminal may collect it immediately. Do not run against production.
do $$
declare
  v_device public.biometric_devices%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
  v_command public.biometric_device_commands%rowtype;
begin
  select * into strict v_device from public.biometric_devices
    where serial='NYU7252101091' and status='active' and push_dialect='acc';
  if v_device.firmware is null or v_device.writes_quarantined_at is not null
     or v_device.validity_update_verified_at is not null then
    raise exception 'This device is not in the closed-gate trial state.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('essl-validity-trial:'||v_device.id::text,0));
  if exists(select 1 from app.biometric_validity_trials
      where device_id=v_device.id and expires_at>now()) then
    raise exception 'Another date trial is active for this device.';
  end if;
  select * into strict v_identity from public.biometric_device_enrollments
    where device_id=v_device.id and enrollment_id='148' and member_id is not null
      and enabled and is_present;
  if exists(select 1 from public.biometric_device_commands
      where device_serial=v_device.serial and status='sent') then
    raise exception 'Finish the active device command before the trial.';
  end if;
  if exists(select 1 from public.biometric_device_commands
      where device_serial=v_device.serial and status='queued'
        and kind not in ('set_validity','sync_users','info')) then
    raise exception 'Finish other queued device work before the trial.';
  end if;
  perform app.queue_member_validity(v_identity.member_id,v_device.serial);
  select * into strict v_identity from public.biometric_device_enrollments
    where id=v_identity.id;
  select * into strict v_command from public.biometric_device_commands
    where device_enrollment_id=v_identity.id and kind='set_validity' and status='queued';
  if v_command.validity_start_date is distinct from v_identity.desired_valid_from
     or v_command.validity_end_date is distinct from v_identity.desired_valid_until then
    raise exception 'The queued dates do not match MyFitDesk.';
  end if;
  if v_command.validity_start_date is null or v_command.validity_end_date is null
     or v_command.validity_end_date < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'The trial member needs a current, valid membership window.';
  end if;
  insert into app.biometric_validity_trials(command_id,device_id,member_id,firmware,expires_at)
    values(v_command.id,v_device.id,v_identity.member_id,v_device.firmware,
      clock_timestamp()+interval '10 minutes');
  raise notice 'PIN 148 trial armed for command %, dates % through %',
    v_command.id,v_command.validity_start_date,v_command.validity_end_date;
end;
$$;
