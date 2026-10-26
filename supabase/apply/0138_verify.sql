-- Read-only deployment checks. Hardware scope and biometric preservation tests remain pending.
with checks(check_name,ok) as(values
 ('removal proofs protected by forced RLS',exists(select 1 from pg_class where oid='app.biometric_removal_checks'::regclass and relrowsecurity and relforcerowsecurity)),
 ('proofs not client accessible',not has_table_privilege('authenticated','app.biometric_removal_checks','select') and not has_table_privilege('service_role','app.biometric_removal_checks','select')),
 ('firmware scope gate and quarantine metadata exist',(select count(*) from information_schema.columns where table_schema='public' and table_name='biometric_devices' and column_name in('scoped_removal_firmware','scoped_removal_verified_at','writes_quarantined_at','writes_quarantine_reason'))=4),
 ('removal uses firmware-specific acceptance',pg_get_functiondef('app.biometric_removal_supported(uuid)'::regprocedure) like '%scoped_removal_firmware=firmware%'),
 ('dispatch validates exact fixed command',pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%v_cmd.command_text is distinct from app.biometric_command_text_for%'),
 ('before and expected user sets captured',pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%insert into app.biometric_removal_checks%'),
 ('acknowledgement requests complete post-read',pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure) like '%status=''awaiting_read''%' and pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure) like '%app.ensure_biometric_inventory_read(v_dev.id)%'),
 ('unexpected user loss quarantines writes',pg_get_functiondef('app.finish_biometric_inventory_read(uuid,integer)'::regprocedure) like '%v_ids=r.expected_ids%' and pg_get_functiondef('app.finish_biometric_inventory_read(uuid,integer)'::regprocedure) like '%writes_quarantined_at=clock_timestamp()%'),
 ('held face installations respect quarantine',pg_get_functiondef('public.validate_biometric_handback(text,bigint)'::regprocedure) like '%d.writes_quarantined_at is null%'),
 ('archive retry is bounded and device scoped',pg_get_functiondef('app.queue_archived_device_removals(uuid)'::regprocedure) like '%d.id=p_device%' and pg_get_functiondef('app.queue_archived_device_removals(uuid)'::regprocedure) like '%limit 100%'),
 ('member branch lifecycle installed',exists(select 1 from pg_trigger where tgrelid='public.members'::regclass and tgname='biometric_member_branch_sync' and not tgisinternal)),
 ('device lifecycle invalidates branch changes',pg_get_functiondef('app.biometric_device_identity_lifecycle()'::regprocedure) like '%new.branch_id is distinct from old.branch_id%'),
 ('confirmed absence permits safe re-enrollment',pg_get_functiondef('public.queue_biometric_command(text,uuid,uuid,integer)'::regprocedure) like '%disabled_reason in(''removed'',''missing'')%'),
 ('private helpers closed',not has_function_privilege('authenticated','app.finish_biometric_inventory_before_removal(uuid,integer)','execute') and not has_function_privilege('service_role','app.queue_archived_device_removals(uuid)','execute'))
)
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from checks order by result,check_name;
