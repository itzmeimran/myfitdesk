-- Read-only dev diagnostic for GS96938A. Run only against pgedlnxuuelmtpmbkdwm.
-- Does not display credential templates, card numbers, phone numbers, or command text.
with target as (
  select id, member_code, organization_id from public.members
  where member_code = 'GS96938A' and deleted_at is null
)
select t.member_code, s.status, s.start_date, s.end_date, s.deleted_at
from target t
left join public.member_subscriptions s on s.member_id = t.id
order by s.start_date desc nulls last;

with target as (
  select id, member_code from public.members
  where member_code = 'GS96938A' and deleted_at is null
)
select t.member_code, e.enrollment_id as device_pin, d.serial as device_serial,
  d.firmware, d.validity_update_firmware, d.validity_update_verified_at,
  e.is_present, e.face_status, e.fingerprint_status,
  e.desired_valid_from, e.desired_valid_until, e.desired_validity_revision,
  e.confirmed_valid_from, e.confirmed_valid_until, e.confirmed_validity_revision,
  e.validity_confirmed_at, e.validity_last_error
from target t
join public.biometric_device_enrollments e on e.member_id = t.id and e.enabled
join public.biometric_devices d on d.id = e.device_id;

with target as (
  select id from public.members
  where member_code = 'GS96938A' and deleted_at is null
)
select c.kind, c.status, c.enrollment_id as device_pin,
  c.validity_start_date, c.validity_end_date, c.validity_revision,
  c.created_at, c.sent_at, c.completed_at, c.result_code, c.result_detail
from public.biometric_device_commands c
join target t on t.id = c.member_id
where c.kind in ('upsert_user', 'authorize_user', 'enroll_face', 'enroll_fingerprint', 'set_validity')
order by c.created_at desc
limit 30;
