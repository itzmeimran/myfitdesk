-- Read-only deployment checks for 0160 (team member door access removal). One result table.
-- Behaviour on a real device is a separate test: see STAFF-DEVICE-ENROLLMENT-HANDOFF.md.
with checks(check_name,ok) as(values
 ('disable trigger installed on staff_memberships',exists(select 1 from pg_trigger where tgrelid='public.staff_memberships'::regclass and tgname='biometric_staff_access_sync' and not tgisinternal)),
 ('delete guard installed on staff_memberships',exists(select 1 from pg_trigger where tgrelid='public.staff_memberships'::regclass and tgname='biometric_staff_removal_guard' and not tgisinternal)),
 ('removal queue helper exists',to_regprocedure('app.queue_staff_identity_removal(uuid)') is not null),
 ('catch-up helper exists',to_regprocedure('app.queue_disabled_staff_device_removals(uuid)') is not null),
 ('insert guard admits a team member for removals only',
   pg_get_functiondef('app.biometric_command_identity_guard()'::regprocedure) like '%e.staff_membership_id is not null and new.member_id is null%'
   and pg_get_functiondef('app.biometric_command_identity_guard()'::regprocedure) like '%new.kind in (''delete_user'', ''delete_authorization'')%'),
 ('dispatcher keeps staff removals instead of cancelling them',
   pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%e.staff_membership_id is not null and c.member_id is null%'),
 ('dispatcher runs the staff catch-up',
   pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%app.queue_disabled_staff_device_removals(v_dev.id)%'),
 ('dispatcher keeps the member rules and the removal proof',
   pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%insert into app.biometric_removal_checks%'
   and pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure) like '%m.deleted_at is null or c.kind in (''delete_user'',''delete_authorization'')%'),
 ('delete guard exempts a gym purge',
   pg_get_functiondef(to_regprocedure('app.biometric_staff_removal_guard()')) like '%app.gym_purge_id%'),
 ('helpers closed to every client role',
   not has_function_privilege('anon',to_regprocedure('app.queue_staff_identity_removal(uuid)'),'execute')
   and not has_function_privilege('authenticated',to_regprocedure('app.queue_staff_identity_removal(uuid)'),'execute')
   and not has_function_privilege('service_role',to_regprocedure('app.queue_staff_identity_removal(uuid)'),'execute')
   and not has_function_privilege('authenticated',to_regprocedure('app.queue_disabled_staff_device_removals(uuid)'),'execute')
   and not has_function_privilege('service_role',to_regprocedure('app.queue_disabled_staff_device_removals(uuid)'),'execute')
   and not has_function_privilege('authenticated',to_regprocedure('app.biometric_staff_access_sync()'),'execute')
   and not has_function_privilege('authenticated',to_regprocedure('app.biometric_staff_removal_guard()'),'execute')),
 ('dispatcher still callable only by the service role',
   has_function_privilege('service_role','public.claim_next_biometric_command(text)','execute')
   and not has_function_privilege('anon','public.claim_next_biometric_command(text)','execute')
   and not has_function_privilege('authenticated','public.claim_next_biometric_command(text)','execute'))
)
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end result from checks order by result,check_name;
