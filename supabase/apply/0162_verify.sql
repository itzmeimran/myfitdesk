-- Read-only verification for 0162.
with definition as (
  select pg_get_functiondef('public.prepare_biometric_handback_for_type(text,text,integer,integer)'::regprocedure) body
)
select check_name, case when ok then 'PASS' else 'FAIL' end result
from (values
  ('typed hand-back uses a real tab delimiter',
    (select position($needle$E'\tNO='$needle$ in body) > 0 from definition)),
  ('typed hand-back no longer searches for literal backslash-t',
    (select position($needle$E'\\tNO='$needle$ in body) = 0 from definition)),
  ('only service role can execute typed hand-back',
    has_function_privilege('service_role','public.prepare_biometric_handback_for_type(text,text,integer,integer)','execute')
    and not has_function_privilege('authenticated','public.prepare_biometric_handback_for_type(text,text,integer,integer)','execute')
    and not has_function_privilege('anon','public.prepare_biometric_handback_for_type(text,text,integer,integer)','execute'))
) checks(check_name,ok)
order by result,check_name;
