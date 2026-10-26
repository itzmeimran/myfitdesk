-- Read-only structural checks; full hardware acceptance remains pending.
with checks(check_name,ok) as(values
 ('private read tables force RLS',(select count(*) from pg_class where oid in(to_regclass('app.biometric_inventory_reads'),to_regclass('app.biometric_inventory_read_ids')) and relrowsecurity and relforcerowsecurity)=2),
 ('snapshot tables inaccessible to clients',not has_table_privilege('authenticated','app.biometric_inventory_reads','select') and not has_table_privilege('anon','app.biometric_inventory_read_ids','select')),
 ('counted command staging is service-only',has_function_privilege('service_role','public.record_biometric_inventory_ids(text,text[],bigint)','execute') and not has_function_privilege('authenticated','public.record_biometric_inventory_ids(text,text[],bigint)','execute') and not has_function_privilege('anon','public.record_biometric_inventory_ids(text,text[],bigint)','execute')),
 ('private readiness helpers closed to clients',not has_function_privilege('authenticated','app.biometric_inventory_ready(uuid)','execute') and not has_function_privilege('service_role','app.ensure_biometric_inventory_read(uuid)','execute')),
 ('count metadata on device',(select count(*) from information_schema.columns where table_schema='public' and table_name='biometric_devices' and column_name in('reported_user_count','reported_user_count_at'))=2),
 ('command proof retained',(select count(*) from information_schema.columns where table_schema='public' and table_name='biometric_device_commands' and column_name in('inventory_verified_at','inventory_read_command_id'))=2),
 ('queue gates existing and new identities',pg_get_functiondef('public.queue_biometric_command(text,uuid,uuid,integer)'::regprocedure) like '%not app.biometric_inventory_ready(v_dev.id)%'),
 ('dispatch checks inventory and serializes claims',pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%app.biometric_write_inventory_allowed(v_cmd.id)%' and pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%essl-claim:%'),
 ('successful read requires atomic promotion',pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure) like '%app.finish_biometric_inventory_read(v_cmd.id,p_return_code)%'),
 ('registration changes reset inventory',exists(select 1 from pg_trigger where tgrelid='public.biometric_devices'::regclass and tgname='reset_biometric_inventory_registration' and not tgisinternal)),
 ('read correlation requires sent command',pg_get_functiondef('public.record_biometric_inventory_ids(text,text[],bigint)'::regprocedure) like '%c.device_cmd_id=p_device_cmd_id%' and pg_get_functiondef('public.record_biometric_inventory_ids(text,text[],bigint)'::regprocedure) like '%c.status=''sent''%'),
 ('promotion validates unique count',pg_get_functiondef('app.finish_biometric_inventory_read(uuid,integer)'::regprocedure) like '%v_expected<>v_count%')
)
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from checks order by result,check_name;
