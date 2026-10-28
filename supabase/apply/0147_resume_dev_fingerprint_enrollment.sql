-- Operational test toggle for dev project pgedlnxuuelmtpmbkdwm only.
-- Reopens MyFitDesk fingerprint requests on the exact test device/firmware.
-- This does not prove or enable duplicate-fingerprint prevention.
do $$
declare
  v_device public.biometric_devices%rowtype;
begin
  select * into strict v_device
    from public.biometric_devices
    where serial = 'NYU7252101091'
      and firmware = 'ZAM70-NF24HA-Ver3.3.11'
      and status = 'active'
    for update;

  if exists (
    select 1 from public.biometric_device_commands c
    where c.device_serial = v_device.serial
      and c.kind = 'enroll_fingerprint'
      and c.status in ('queued', 'sent')
  ) then
    raise exception 'A fingerprint enrollment is active; wait before changing the test gate.';
  end if;

  update public.biometric_devices
    set fingerprint_enrollment_paused_at = null
    where id = v_device.id;
end;
$$;
