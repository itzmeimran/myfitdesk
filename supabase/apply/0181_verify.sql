-- Read-only verification of 0181. Run against the intended project reference.
with checks(check_name, ok) as (
  values
    ('Catalog is private and has forced RLS',
      exists (
        select 1 from pg_class
        where oid = 'app.biometric_device_models'::regclass
          and relrowsecurity and relforcerowsecurity
      ) and not exists (
        select 1 from unnest(array['anon', 'authenticated', 'service_role']) as roles(role_name)
        where has_table_privilege(role_name, 'app.biometric_device_models', 'SELECT,INSERT,UPDATE,DELETE')
      )),
    ('All three seeded models have the expected enrollment capabilities',
      (select count(*) = 3 from app.biometric_device_models
       where (model_key, supports_face, supports_fingerprint, supports_card) in (
         ('eSSL K90 Pro', false, true, true),
         ('eSSL X990', false, true, true),
         ('eSSL AIFace Orcus', true, true, true)
       ))),
    ('Enrollment-options RPC is restricted to authenticated callers',
      has_function_privilege('authenticated', 'public.list_member_device_enrollment_options(uuid)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.list_member_device_enrollment_options(uuid)', 'EXECUTE')
      and not has_function_privilege('service_role', 'public.list_member_device_enrollment_options(uuid)', 'EXECUTE')),
    ('Enrollment-options RPC uses the scoped device list and its order',
      pg_get_functiondef('public.list_member_device_enrollment_options(uuid)'::regprocedure)
        like '%public.list_member_devices(p_member_id)%'
      and pg_get_functiondef('public.list_member_device_enrollment_options(uuid)'::regprocedure)
        ilike '%order by offered.ordinal%')
)
select check_name, case when ok then 'PASS' else 'FAIL' end as result
from checks order by check_name;
