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
select check_name,case when coalesce(ok,false) then 'PASS' else 'FAIL' end as result from checks order by result,check_name;
