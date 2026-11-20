-- Read-only verification for 0156. This intentionally checks only relay
-- admission; later Smart Access migrations replaced the hand-back functions.
with relay as (
  select
    p.oid,
    pg_get_functiondef(p.oid) as body,
    regexp_replace(pg_get_functiondef(p.oid), '[[:space:]]', '', 'g') as compact_body
  from pg_proc p
  where p.oid = to_regprocedure(
    'public.accept_biometric_relay_request(text,uuid,timestamptz)'
  )
), checks(check_name, ok) as (
  values
    ('relay admission function exists', exists(select 1 from relay)),
    ('unregistered serial reaches signed discovery path', exists(
      select 1 from relay
      where compact_body like
        '%ifexists(select1frompublic.biometric_devicesdwhered.serial=v_serial)andnotexists(%'
    )),
    ('registered inactive device remains blocked', exists(
      select 1 from relay
      where body like '%d.status = ''active''%'
        and body like '%app.smart_access_active(d.organization_id)%'
        and body like '%return ''inactive''%'
    )),
    ('freshness replay and serialized rate limit remain enforced', exists(
      select 1 from relay
      where body like '%> 60%'
        and body like '%pg_advisory_xact_lock%'
        and body like '%return ''replay''%'
        and body like '%return ''rate_limited''%'
    )),
    ('relay admission remains service-role only',
      to_regprocedure('public.accept_biometric_relay_request(text,uuid,timestamptz)') is not null
      and has_function_privilege(
        'service_role',
        'public.accept_biometric_relay_request(text,uuid,timestamptz)',
        'execute'
      )
      and not has_function_privilege(
        'authenticated',
        'public.accept_biometric_relay_request(text,uuid,timestamptz)',
        'execute'
      )
      and not has_function_privilege(
        'anon',
        'public.accept_biometric_relay_request(text,uuid,timestamptz)',
        'execute'
      ))
)
select check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by result, check_name;
