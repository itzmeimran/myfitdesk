-- Read-only production verification of the K90 fingerprint workflow.
select 'private jobs and relay credentials' as check_name,
  case when not exists (
    select 1 from unnest(array['anon','authenticated','service_role']) as r(role_name)
    where has_table_privilege(r.role_name,'app.k90_fingerprint_jobs','SELECT,INSERT,UPDATE,DELETE')
       or has_table_privilege(r.role_name,'app.k90_fingerprint_relays','SELECT,INSERT,UPDATE,DELETE')
  ) then 'PASS' else 'FAIL' end as result
union all
select 'enrollment completion queues fingerprint backup',
  case when exists (
    select 1 from pg_trigger where tgrelid='public.biometric_device_commands'::regclass
      and tgname='queue_k90_fingerprint_backup_on_enrollment' and tgenabled in ('O','A')
  ) then 'PASS' else 'FAIL' end
union all
select 'anonymous requests cannot queue owner restores',
  case when not has_function_privilege('anon','public.queue_k90_fingerprint_operation(uuid,uuid,boolean)','EXECUTE')
    and has_function_privilege('authenticated','public.queue_k90_fingerprint_operation(uuid,uuid,boolean)','EXECUTE')
  then 'PASS' else 'FAIL' end
union all
select 'relay rejects invalid credentials',
  case when public.k90_fingerprint_relay(repeat('0',64),'NFZ8262800766','192.0.2.1','claim') is null
    then 'PASS' else 'FAIL' end
union all
select 'existing test fingerprint backup is intact',
  case when exists (
    select 1 from app.biometric_k90_pro_backups b join public.biometric_device_enrollments e on e.id=b.device_enrollment_id
    where e.device_serial='NFZ8262800766' and e.enrollment_id='TA88499A' and b.fingerprint_ciphertext is not null
  ) then 'PASS' else 'FAIL' end;
