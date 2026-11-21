-- Read-only verification for 0171_biometric_enrollment_id_replacement_safety.sql.
with checks(check_name, ok) as (values
  ('legacy enrollment IDs are immutable',
    pg_get_functiondef('app.member_biometric_enrollments_immutable_keys()'::regprocedure)
      like '%saved enrollment ID cannot be edited%'),
  ('legacy unlink guard runs before delete',
    exists(select 1 from pg_trigger where tgrelid='public.member_biometric_enrollments'::regclass
      and tgname='biometric_unlink_device_identities' and not tgisinternal and (tgtype & 2)=2)),
  ('replacement reason survives verified removal',
    exists(select 1 from pg_trigger where tgrelid='public.biometric_device_enrollments'::regclass
      and tgname='preserve_biometric_replacement_reason' and not tgisinternal)
    and pg_get_functiondef('app.preserve_biometric_replacement_reason()'::regprocedure)
      like '%replacement_removed%'),
  ('member removal is device scoped',
    pg_get_functiondef('public.remove_member_device_enrollment(uuid,uuid)'::regprocedure)
      like '%device_id = v_device.id%'
    and pg_get_functiondef('public.remove_member_device_enrollment(uuid,uuid)'::regprocedure)
      like '%queue_member_identity_replacement_removal%'),
  ('replacement queues guarded physical deletion',
    pg_get_functiondef('app.queue_member_identity_replacement_removal(uuid)'::regprocedure)
      like '%delete_user%'
    and pg_get_functiondef('app.queue_member_identity_replacement_removal(uuid)'::regprocedure)
      like '%replacement_requested%'),
  ('relink waits for complete inventory and old removal',
    pg_get_functiondef('public.link_member_device_enrollment(uuid,uuid,text)'::regprocedure)
      like '%biometric_inventory_ready%'
    and pg_get_functiondef('public.link_member_device_enrollment(uuid,uuid,text)'::regprocedure)
      like '%replacement_requested%'
    and pg_get_functiondef('public.link_member_device_enrollment(uuid,uuid,text)'::regprocedure)
      like '%status = ''succeeded''%'),
  ('authenticated may request scoped removal',
    has_function_privilege('authenticated','public.remove_member_device_enrollment(uuid,uuid)','execute')),
  ('anonymous may not request scoped removal',
    not has_function_privilege('anon','public.remove_member_device_enrollment(uuid,uuid)','execute')),
  ('private replacement helper is not remotely executable',
    not has_function_privilege('authenticated','app.queue_member_identity_replacement_removal(uuid)','execute')
    and not has_function_privilege('service_role','app.queue_member_identity_replacement_removal(uuid)','execute'))
)
select check_name, case when ok then 'PASS' else 'FAIL' end result from checks order by check_name;
