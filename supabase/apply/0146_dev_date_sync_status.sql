-- Read-only per-member status for the exact dev device.
select e.enrollment_id,e.desired_valid_from,e.desired_valid_until,
  e.confirmed_valid_from,e.confirmed_valid_until,
  e.desired_validity_revision,e.confirmed_validity_revision,
  c.status latest_date_command_status,c.result_code latest_result_code
from public.biometric_device_enrollments e
join public.biometric_devices d on d.id=e.device_id
join public.members m on m.id=e.member_id and m.deleted_at is null
left join lateral (
  select q.status,q.result_code from public.biometric_device_commands q
  where q.device_enrollment_id=e.id and q.kind='set_validity'
  order by q.created_at desc limit 1
) c on true
where d.serial='NYU7252101091' and e.enabled and e.is_present
order by e.enrollment_id;
