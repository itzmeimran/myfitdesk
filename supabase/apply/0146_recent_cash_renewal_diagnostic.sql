-- Read-only. Run in DEV project pgedlnxuuelmtpmbkdwm.
-- Shows recent cash renewals and the corresponding device date state.
-- Narrow to one member by adding: and m.member_code = 'THE_CODE'
with recent as (
  select p.id payment_id,p.member_id,p.subscription_id,p.paid_at,p.created_at,
         row_number() over (partition by p.member_id order by p.created_at desc) as rn
  from public.payments p
  where p.method='cash' and p.status='succeeded'
    and p.created_at >= now()-interval '7 days'
)
select m.member_code,r.payment_id,r.paid_at,r.created_at payment_recorded_at,
       s.id membership_id,s.created_at membership_created_at,s.status membership_status,s.start_date myfitdesk_start,
       s.end_date myfitdesk_expiry,d.serial device_serial,e.enrollment_id device_pin,
       e.desired_valid_from,e.desired_valid_until,e.confirmed_valid_from,e.confirmed_valid_until,
       e.desired_validity_revision,e.confirmed_validity_revision,
       d.validity_update_verified_at,d.validity_update_firmware,d.firmware,
       c.status date_command_status,c.created_at date_command_created_at,
       c.sent_at date_command_sent_at,c.completed_at date_command_completed_at,
       c.inventory_verified_at inventory_verified_at_send,
       read_cmd.created_at inventory_command_created_at,
       read_cmd.sent_at inventory_command_sent_at,
       read_cmd.completed_at inventory_command_completed_at,
       round(extract(epoch from c.sent_at-s.created_at)::numeric,3) membership_to_send_seconds,
       round(extract(epoch from c.completed_at-s.created_at)::numeric,3) membership_to_device_result_seconds,
       c.result_detail date_command_result
from recent r
join public.members m on m.id=r.member_id
left join public.member_subscriptions s on s.id=r.subscription_id
left join public.biometric_device_enrollments e on e.member_id=m.id and e.enabled
left join public.biometric_devices d on d.id=e.device_id
left join lateral (
  select q.status,q.created_at,q.sent_at,q.completed_at,q.result_detail,
         q.inventory_verified_at,q.inventory_read_command_id
  from public.biometric_device_commands q
  where q.device_enrollment_id=e.id and q.kind='set_validity'
  order by q.created_at desc limit 1
) c on true
left join public.biometric_device_commands read_cmd on read_cmd.id=c.inventory_read_command_id
where r.rn <= 2
order by r.created_at desc limit 30;
