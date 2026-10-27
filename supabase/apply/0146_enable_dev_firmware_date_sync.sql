-- DEV ONLY: pgedlnxuuelmtpmbkdwm, device NYU7252101091.
-- Owner requested automatic expiry-date sync now. Scoped physical trials on
-- this exact firmware preserved face (PIN 148) and face+fingerprint (GS96938A).
-- Card/password and connected-lock tests remain on the acceptance checklist.
-- This does not change the fingerprint-enrollment pause or removal gate.
do $$
declare
  v_device public.biometric_devices%rowtype;
  v_member record;
begin
  select * into strict v_device from public.biometric_devices
    where serial='NYU7252101091' and firmware='ZAM70-NF24HA-Ver3.3.11'
      and status='active' and push_dialect='acc'
    for update;
  if v_device.writes_quarantined_at is not null then
    raise exception 'Device writes are quarantined; date sync was not enabled.';
  end if;
  if v_device.fingerprint_enrollment_paused_at is null then
    raise exception 'Expected fingerprint enrollment pause is not active.';
  end if;
  if not exists (
    select 1 from app.biometric_validity_trials t
    join public.biometric_device_commands c on c.id=t.command_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
    where t.device_id=v_device.id and t.firmware=v_device.firmware
      and e.enrollment_id='148' and c.kind='set_validity'
      and c.status='succeeded' and c.result_code=0
      and c.validity_end_date='2026-11-27'
  ) or not exists (
    select 1 from app.biometric_validity_trials t
    join public.biometric_device_commands c on c.id=t.command_id
    join public.biometric_device_enrollments e on e.id=c.device_enrollment_id
    where t.device_id=v_device.id and t.firmware=v_device.firmware
      and e.enrollment_id='GS96938A' and c.kind='set_validity'
      and c.status='succeeded' and c.result_code=0
      and c.validity_end_date='2026-11-27'
      and e.face_enrolled_at is not null and e.fingerprint_enrolled_at is not null
  ) then
    raise exception 'The exact-firmware face/fingerprint date trials are incomplete.';
  end if;
  if v_device.validity_update_verified_at is not null
     and v_device.validity_update_firmware is distinct from v_device.firmware then
    raise exception 'A different firmware was previously accepted; review before changing it.';
  end if;
  update public.biometric_devices
    set validity_update_firmware=firmware,
        validity_update_verified_at=coalesce(validity_update_verified_at,clock_timestamp())
    where id=v_device.id;

  -- Recompute all linked members from their current MyFitDesk subscriptions.
  -- This picks up edits or renewals whose earlier trigger did not queue a row.
  for v_member in
    select distinct e.member_id from public.biometric_device_enrollments e
    join public.members m on m.id=e.member_id and m.deleted_at is null
    where e.device_id=v_device.id and e.enabled and e.is_present
      and e.member_id is not null
  loop
    perform app.queue_member_validity(v_member.member_id,v_device.serial);
  end loop;
end;
$$;
