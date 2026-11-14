with checks(name,pass) as (values
 ('insert guard rebuilds new-member commands',pg_get_functiondef('app.biometric_command_identity_guard()'::regprocedure)
   like '%biometric_upsert_text_for_device%'),
 ('old X990 creation rows are not trusted as validity proof',not exists(
   select 1 from public.biometric_device_enrollments e join public.biometric_devices d on d.id=e.device_id
   where d.validity_command_profile='tna_expires_v1' and e.validity_confirmed_at is not null
    and exists(select 1 from public.biometric_device_commands c where c.device_enrollment_id=e.id
      and c.kind='upsert_user' and c.status='succeeded' and c.command_text not like E'%\tExpires=1\t%')
    and not exists(select 1 from public.biometric_device_commands v where v.device_enrollment_id=e.id
      and v.kind='set_validity' and v.status='succeeded' and v.command_text like E'%\tExpires=1\t%'))),
 ('all queued X990 validity commands use Expires',not exists(
   select 1 from public.biometric_device_commands c join public.biometric_devices d on d.serial=c.device_serial
   where d.validity_command_profile='tna_expires_v1' and c.kind='set_validity' and c.status='queued'
    and c.command_text not like E'%\tExpires=1\t%')),
 ('guard remains private',not has_function_privilege('anon','app.biometric_command_identity_guard()','execute')
   and not has_function_privilege('authenticated','app.biometric_command_identity_guard()','execute'))
)
select name,case when pass then 'PASS' else 'FAIL' end result from checks order by name;
