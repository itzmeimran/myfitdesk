-- 0151 verify. Read-only: one PASS/FAIL table.
with f as (
  select p.oid, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='app' and p.proname='complete_biometric_command_before_install'
)
select * from (values
  ('fingerprint -12 is re-queued like face',
     exists(select 1 from f where d like '%kind in (''enroll_face'', ''enroll_fingerprint'') and p_return_code = -12 and v_cmd.attempts < 4%')),
  ('the retried credential is the command''s own, not always face',
     exists(select 1 from f where d like '%app.biometric_credential_of(v_cmd.kind), ''pending''%')),
  ('fingerprint failures have plain-language details',
     exists(select 1 from f where d like '%No finger was placed in time%')),
  ('face messages unchanged',
     exists(select 1 from f where d like '%Nobody presented a face in time%')),
  ('anon cannot run it', not coalesce((select has_function_privilege('anon', oid, 'execute') from f), true)),
  ('authenticated cannot run it', not coalesce((select has_function_privilege('authenticated', oid, 'execute') from f), true))
) v(check_name, passed)
order by 1;
