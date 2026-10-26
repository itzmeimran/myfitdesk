-- Read-only deployment checks. Sparse-update firmware preservation must be tested separately.
with checks(check_name,ok) as(values
 ('desired and confirmed revisions tracked',(select count(*) from information_schema.columns where table_schema='public' and table_name='biometric_device_enrollments' and column_name in('desired_validity_revision','confirmed_validity_revision','validity_confirmed_at','validity_evaluated_at'))=4),
 ('commands snapshot access revision',(select count(*) from information_schema.columns where table_schema='public' and table_name='biometric_device_commands' and column_name in('validity_start_date','validity_end_date','validity_revision'))=3),
 ('existing-user command excludes credential and identity fields',app.biometric_validity_text('TEST',date '2026-10-01',date '2026-10-31') not similar to '%(CardNo|Password|Name=|Group=|Privilege)%'),
 ('firmware-specific capability required',pg_get_functiondef('app.biometric_validity_supported(uuid)'::regprocedure) like '%validity_update_firmware=firmware%' and pg_get_functiondef('app.biometric_validity_supported(uuid)'::regprocedure) like '%validity_update_verified_at is not null%'),
 ('window groups only adjacent periods',pg_get_functiondef('app.member_door_window_at(uuid,date)'::regprocedure) like '%start_date>prior_end+1%'),
 ('clock uses IST',pg_get_functiondef('app.member_door_window(uuid)'::regprocedure) like '%Asia/Kolkata%'),
 ('all local identity sources covered',pg_get_functiondef('app.queue_member_validity(uuid,text)'::regprocedure) not like '%source=''allocated''%' and pg_get_functiondef('public.queue_validity_backfill(uuid)'::regprocedure) not like '%source=''allocated''%'),
 ('poll reconciliation bounded',pg_get_functiondef('app.reconcile_biometric_validity(uuid)'::regprocedure) like '%limit 100%' and pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%app.reconcile_biometric_validity(v_dev.id)%'),
 ('date dispatch respects capability',pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%kind<>''set_validity'' or app.biometric_validity_supported(v_dev.id)%'),
 ('chosen write refreshed before send',pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%app.queue_member_validity(v_cmd.member_id,v_serial)%'),
 ('completion confirms its captured revision',pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure) like '%confirmed_validity_revision=v_cmd.validity_revision%'),
 ('linking queues reconciliation',exists(select 1 from pg_trigger where tgrelid='public.biometric_device_enrollments'::regclass and tgname='biometric_identity_validity_sync' and not tgisinternal)),
 ('repair RPC closed to anonymous callers',not has_function_privilege('anon','public.reconcile_member_door_access(uuid,uuid)','execute') and has_function_privilege('authenticated','public.reconcile_member_door_access(uuid,uuid)','execute')),
 ('internal reconciliation closed',not has_function_privilege('authenticated','app.reconcile_biometric_validity(uuid)','execute') and not has_function_privilege('anon','app.member_door_window_at(uuid,date)','execute'))
)
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from checks order by result,check_name;
