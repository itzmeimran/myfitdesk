-- Read-only status after enabling dev date sync. Pending rows may take several
-- device polls to complete. PASS means every linked member's latest window is
-- acknowledged by the device queue, not that a physical lock was tested.
with device as (
  select * from public.biometric_devices
  where serial='NYU7252101091' and firmware='ZAM70-NF24HA-Ver3.3.11'
), scoped as (
  select e.* from public.biometric_device_enrollments e
  join device d on d.id=e.device_id
  join public.members m on m.id=e.member_id and m.deleted_at is null
  where e.enabled and e.is_present
), checks(name,pass) as (
  values
  ('exact firmware date sync enabled',exists (
    select 1 from device d where d.validity_update_verified_at is not null
      and d.validity_update_firmware=d.firmware
      and app.biometric_validity_supported(d.id)
  )),
  ('fingerprint enrollment remains paused',exists (
    select 1 from device where fingerprint_enrollment_paused_at is not null
  )),
  ('no queued or sent date commands',not exists (
    select 1 from public.biometric_device_commands c join device d on d.serial=c.device_serial
    where c.kind='set_validity' and c.status in ('queued','sent')
  )),
  ('all present members have confirmed current windows',not exists (
    select 1 from scoped e
    where e.confirmed_validity_revision is distinct from e.desired_validity_revision
      or e.confirmed_valid_from is distinct from e.desired_valid_from
      or e.confirmed_valid_until is distinct from e.desired_valid_until
      or e.validity_confirmed_at is null
  )),
  ('confirmed windows match current memberships',not exists (
    select 1 from scoped e
    cross join lateral app.member_door_window(e.member_id) w
    where e.confirmed_valid_from is distinct from w.start_date
      or e.confirmed_valid_until is distinct from w.end_date
  ))
)
select name,case when pass then 'PASS' else 'PENDING' end result from checks;
