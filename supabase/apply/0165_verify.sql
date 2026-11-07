-- Read-only check for 0165. One result table.
select check_name, case when ok then 'PASS' else 'FAIL' end as result from (
  select 'table exists' as check_name, to_regclass('public.signup_email_otps') is not null as ok
  union all select 'rls forced', coalesce((select relrowsecurity and relforcerowsecurity from pg_class where oid = to_regclass('public.signup_email_otps')), false)
  union all select 'issue fn exists', to_regprocedure('public.issue_signup_email_otp(uuid,text,text,integer,integer)') is not null
  union all select 'verify fn exists', to_regprocedure('public.verify_signup_email_otp(text,text)') is not null
  union all select 'anon cannot issue', coalesce(not has_function_privilege('anon', to_regprocedure('public.issue_signup_email_otp(uuid,text,text,integer,integer)'), 'execute'), false)
  union all select 'authenticated cannot issue', coalesce(not has_function_privilege('authenticated', to_regprocedure('public.issue_signup_email_otp(uuid,text,text,integer,integer)'), 'execute'), false)
  union all select 'anon cannot verify', coalesce(not has_function_privilege('anon', to_regprocedure('public.verify_signup_email_otp(text,text)'), 'execute'), false)
  union all select 'authenticated cannot verify', coalesce(not has_function_privilege('authenticated', to_regprocedure('public.verify_signup_email_otp(text,text)'), 'execute'), false)
  union all select 'service_role can verify', coalesce(has_function_privilege('service_role', to_regprocedure('public.verify_signup_email_otp(text,text)'), 'execute'), false)
  union all select 'anon cannot look up users', coalesce(not has_function_privilege('anon', to_regprocedure('public.signup_user_by_email(text)'), 'execute'), false)
  union all select 'authenticated cannot look up users', coalesce(not has_function_privilege('authenticated', to_regprocedure('public.signup_user_by_email(text)'), 'execute'), false)
  union all select 'authenticated cannot read table', coalesce(not has_table_privilege('authenticated', to_regclass('public.signup_email_otps'), 'select'), false)
) c;
