-- DEV ONLY (pgedlnxuuelmtpmbkdwm). Opens name sync for ONE member on ONE device for 60 minutes,
-- so the acceptance test can be run without touching anyone else.
--
-- Before running: confirm on the device that this member's face AND fingerprint verify.
-- Then run this, rename the member in MyFitDesk (Edit member), and watch the device:
--   1. the command appears in biometric_device_commands as a set_validity with Name=...
--   2. User Mgt on the device shows the new name
--   3. face AND fingerprint still verify for this member
-- If either biometric is lost, do not open the gate; tell me and we stop at option C.
do $$
declare
  v_pin text := 'GS96938A';   -- the test member's device ID (face + fingerprint enrolled)
  v_device public.biometric_devices%rowtype;
  v_identity public.biometric_device_enrollments%rowtype;
begin
  select * into strict v_device from public.biometric_devices
    where serial='NYU7252101091' and status='active' and push_dialect='acc'
      and firmware='ZAM70-NF24HA-Ver3.3.11';
  if v_device.writes_quarantined_at is not null or v_device.validity_update_verified_at is null then
    raise exception 'The date gate must be open on this device first (0146).';
  end if;
  select * into strict v_identity from public.biometric_device_enrollments
    where device_id=v_device.id and enrollment_id=v_pin
      and member_id is not null and enabled and is_present
      and face_status='enrolled' and fingerprint_status='enrolled';
  insert into app.biometric_name_trials(device_id,member_id,firmware,expires_at)
    values(v_device.id,v_identity.member_id,v_device.firmware,clock_timestamp()+interval '60 minutes')
    on conflict (device_id,member_id) do update
      set firmware=excluded.firmware, created_at=clock_timestamp(), expires_at=excluded.expires_at;
  raise notice 'Name trial armed for % until %', v_pin, clock_timestamp()+interval '60 minutes';
end $$;
