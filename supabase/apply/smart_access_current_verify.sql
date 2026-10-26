-- Current Smart Access checks: SELECT only; no device commands.
begin read only;
with all_checks as (
select '0133'::text migration,check_name,result from (
-- 0133 read-only verification. No templates, secrets or member identifiers are returned.
with checks(check_name, ok) as (
  values
  ('private replay table exists with RLS forced',
    exists(select 1 from pg_class where oid=to_regclass('app.biometric_relay_requests') and relrowsecurity and relforcerowsecurity)),
  ('replay records are not readable by clients',
    not has_table_privilege('anon',to_regclass('app.biometric_relay_requests'),'select')
    and not has_table_privilege('authenticated',to_regclass('app.biometric_relay_requests'),'select')),
  ('hand-back authorization is recorded on each command',
    exists(select 1 from information_schema.columns where table_schema='public' and table_name='biometric_device_commands' and column_name='handback_authorized_at')),
  ('relay admission is service-role only',
    to_regprocedure('public.accept_biometric_relay_request(text,uuid,timestamptz)') is not null
    and not has_function_privilege('anon',to_regprocedure('public.accept_biometric_relay_request(text,uuid,timestamptz)'),'execute')
    and not has_function_privilege('authenticated',to_regprocedure('public.accept_biometric_relay_request(text,uuid,timestamptz)'),'execute')
    and has_function_privilege('service_role',to_regprocedure('public.accept_biometric_relay_request(text,uuid,timestamptz)'),'execute')),
  ('template write authorization is service-role only',
    coalesce(to_regprocedure('public.prepare_biometric_handback(text,text)'),to_regprocedure('public.authorize_biometric_handback(text,text)')) is not null
    and not has_function_privilege('anon',coalesce(to_regprocedure('public.prepare_biometric_handback(text,text)'),to_regprocedure('public.authorize_biometric_handback(text,text)')),'execute')
    and not has_function_privilege('authenticated',coalesce(to_regprocedure('public.prepare_biometric_handback(text,text)'),to_regprocedure('public.authorize_biometric_handback(text,text)')),'execute')
    and has_function_privilege('service_role',coalesce(to_regprocedure('public.prepare_biometric_handback(text,text)'),to_regprocedure('public.authorize_biometric_handback(text,text)')),'execute')),
  ('admission enforces freshness, replay and a serialized device rate limit',
    exists(select 1 from pg_proc where oid=to_regprocedure('public.accept_biometric_relay_request(text,uuid,timestamptz)')
      and pg_get_functiondef(oid) like '%pg_advisory_xact_lock%'
      and pg_get_functiondef(oid) like '%rate_limited%'
      and pg_get_functiondef(oid) like '%replay%'
      and pg_get_functiondef(oid) like '%> 60%')),
  ('authorization checks the device, member, PIN, recent face capture and one-use state',
    exists(select 1 from pg_proc where oid=coalesce(to_regprocedure('public.prepare_biometric_handback(text,text)'),to_regprocedure('public.authorize_biometric_handback(text,text)'))
      and regexp_replace(pg_get_functiondef(oid),'[[:space:]]','','g') like '%m.deleted_atisnull%'
      and regexp_replace(pg_get_functiondef(oid),'[[:space:]]','','g') like '%q.enrollment_id=p_pin%'
      and regexp_replace(pg_get_functiondef(oid),'[[:space:]]','','g') like '%handback_authorized_atisnull%'
      and regexp_replace(pg_get_functiondef(oid),'[[:space:]]','','g') like '%q.kind=''enroll_face''%'
      and pg_get_functiondef(oid) like '%10 minutes%'))
)
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end as result from checks order by result,check_name
) checks
union all
select '0134'::text migration,check_name,result from (
-- Read-only deployment checks. Functional and real-device acceptance are a later checkpoint.
with checks(check_name,ok) as(values
 ('device identity table is protected by forced RLS',exists(select 1 from pg_class where oid=to_regclass('public.biometric_device_enrollments') and relrowsecurity and relforcerowsecurity)),
 ('clients cannot insert or update identities directly',not has_table_privilege('authenticated',to_regclass('public.biometric_device_enrollments'),'insert') and not has_table_privilege('authenticated',to_regclass('public.biometric_device_enrollments'),'update')),
 ('device/PIN identity is unique and device scope has a composite FK',exists(select 1 from pg_constraint where conrelid=to_regclass('public.biometric_device_enrollments') and contype='u' and pg_get_constraintdef(oid) like '%device_id, enrollment_id%') and exists(select 1 from pg_constraint where conrelid=to_regclass('public.biometric_device_enrollments') and contype='f' and pg_get_constraintdef(oid) like '%device_id, organization_id, integration_id, device_serial%')),
 ('commands carry the scoped identity snapshot',exists(select 1 from information_schema.columns where table_schema='public' and table_name='biometric_device_commands' and column_name='device_enrollment_id')),
 ('person commands have an identity guard',exists(select 1 from pg_trigger where tgrelid=to_regclass('public.biometric_device_commands') and tgname='biometric_command_identity_guard' and not tgisinternal)),
 ('attendance has device and branch snapshots', (select count(*) from information_schema.columns where table_schema='public' and table_name in ('member_attendance_events','staff_attendance_events') and column_name in ('biometric_device_id','recorded_branch_id'))=4),
 ('attendance resolves the device before the person',exists(select 1 from pg_proc where oid=to_regprocedure('public.ingest_biometric_attendance(uuid,jsonb,timestamptz)') and pg_get_functiondef(oid) like '%e.device_id=v_device.id%' and pg_get_functiondef(oid) not like '%select e.member_id into v_member%')),
 ('archive uses confirmed identities and has no branch-device fallback',exists(select 1 from pg_proc where oid=to_regprocedure('app.biometric_member_archive_sync()') and pg_get_functiondef(oid) like '%e.member_id=new.id%' and pg_get_functiondef(oid) not like '%d.branch_id = new.branch_id%')),
 ('hand-back is bound to the command device identity',exists(select 1 from pg_proc where oid=to_regprocedure('public.authorize_biometric_handback(text,text)') and pg_get_functiondef(oid) like '%l.id=q.device_enrollment_id%')),
 ('device registration changes cancel stale work',exists(select 1 from pg_trigger where tgrelid=to_regclass('public.biometric_devices') and tgname='biometric_device_identity_lifecycle' and not tgisinternal)),
 ('owner/staff linking endpoints are closed to anon',not has_function_privilege('anon',to_regprocedure('public.link_member_device_enrollment(uuid,uuid,text)'),'execute') and has_function_privilege('authenticated',to_regprocedure('public.link_member_device_enrollment(uuid,uuid,text)'),'execute') and not has_function_privilege('anon',to_regprocedure('public.link_staff_device_enrollment(uuid,uuid,text)'),'execute')),
 ('internal identity mutation helpers are closed to clients',not has_function_privilege('authenticated',to_regprocedure('app.biometric_set_device_credential(uuid,text,text,text,boolean)'),'execute') and not has_function_privilege('anon',to_regprocedure('app.biometric_command_identity_guard()'),'execute'))
)
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end as result from checks order by result,check_name
) checks
union all
select '0135'::text migration,check_name,result from (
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
 ('successful read requires atomic promotion',pg_get_functiondef(coalesce(to_regprocedure('app.complete_biometric_command_before_install(text,bigint,integer,text)'),to_regprocedure('public.complete_biometric_command(text,bigint,integer,text)'))) like '%app.finish_biometric_inventory_read(v_cmd.id,p_return_code)%'),
 ('registration changes reset inventory',exists(select 1 from pg_trigger where tgrelid='public.biometric_devices'::regclass and tgname='reset_biometric_inventory_registration' and not tgisinternal)),
 ('read correlation requires sent command',pg_get_functiondef('public.record_biometric_inventory_ids(text,text[],bigint)'::regprocedure) like '%c.device_cmd_id=p_device_cmd_id%' and pg_get_functiondef('public.record_biometric_inventory_ids(text,text[],bigint)'::regprocedure) like '%c.status=''sent''%'),
 ('promotion validates unique count',pg_get_functiondef(coalesce(to_regprocedure('app.finish_biometric_inventory_before_removal(uuid,integer)'),to_regprocedure('app.finish_biometric_inventory_read(uuid,integer)'))) like '%v_expected<>v_count%')
)
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from checks order by result,check_name
) checks
union all
select '0136'::text migration,check_name,result from (
-- Read-only checks; physical face verification remains part of acceptance testing.
with checks(check_name,ok) as(values
 ('installation metadata retained',(select count(*) from information_schema.columns where table_schema='public' and table_name='biometric_device_commands' and column_name in('capture_completed_at','handback_device_cmd_id','handback_completed_at','handback_result_code'))=4),
 ('unique installation command IDs',exists(select 1 from pg_constraint where conrelid='public.biometric_device_commands'::regclass and contype='u' and pg_get_constraintdef(oid)='UNIQUE (handback_device_cmd_id)')),
 ('historical capture report date preserved',exists(select 1 from information_schema.columns where table_schema='public' and table_name='biometric_device_enrollments' and column_name='face_preverification_reported_at')),
 ('face states distinguish installation and unverified history',exists(select 1 from pg_constraint where conrelid='public.biometric_device_enrollments'::regclass and conname='biometric_device_enrollments_face_status_check' and pg_get_constraintdef(oid) like '%installing%' and pg_get_constraintdef(oid) like '%unverified%')),
 ('old untracked API disabled',not has_function_privilege('service_role','public.authorize_biometric_handback(text,text)','execute')),
 ('tracked APIs service-only',has_function_privilege('service_role','public.prepare_biometric_handback(text,text)','execute') and not has_function_privilege('authenticated','public.prepare_biometric_handback(text,text)','execute') and not has_function_privilege('anon','public.validate_biometric_handback(text,bigint)','execute')),
 ('internal completion helper closed',not has_function_privilege('authenticated','app.complete_biometric_command_before_install(text,bigint,integer,text)','execute') and not has_function_privilege('service_role','app.complete_biometric_command_before_install(text,bigint,integer,text)','execute')),
 ('capture waits for install',pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure) like '%capture_completed_at=clock_timestamp()%' and pg_get_functiondef('public.complete_biometric_command(text,bigint,integer,text)'::regprocedure) like '%public.validate_biometric_handback(p_serial,p_device_cmd_id)%'),
 ('installation ID sequence not client accessible',not has_sequence_privilege('authenticated','app.biometric_handback_command_ids','usage')),
 ('lost handback becomes a retryable failure',pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%c.handback_authorized_at<now()-interval ''2 minutes''%'),
 ('held attempt checks current identity',pg_get_functiondef('public.validate_biometric_handback(text,bigint)'::regprocedure) like '%e.id=c.device_enrollment_id%' and pg_get_functiondef('public.validate_biometric_handback(text,bigint)'::regprocedure) like '%c.status=''sent''%')
)
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from checks order by result,check_name
) checks
union all
select '0137'::text migration,check_name,result from (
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
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from checks order by result,check_name
) checks
union all
select '0138'::text migration,check_name,result from (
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
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from checks order by result,check_name
) checks
)
select migration,count(*)::int checks,count(*) filter(where result='PASS')::int passed,
 coalesce(jsonb_agg(check_name) filter(where result<>'PASS'),'[]') failures
from all_checks group by migration order by migration;
commit;
