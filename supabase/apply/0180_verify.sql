select 'Lifecycle test targets default to empty' as check_name,
 case when not exists(select 1 from app.k90_lifecycle_targets) then 'PASS' else 'FAIL' end as result
union all select 'No automatic expiry target active',
 case when not exists(select 1 from app.k90_lifecycle_targets where expiry_enabled) then 'PASS' else 'FAIL' end
union all select 'Lifecycle state is private',
 case when not exists(select 1 from unnest(array['anon','authenticated','service_role']) r(role_name)
  where has_table_privilege(r.role_name,'app.k90_lifecycle_targets','SELECT,INSERT,UPDATE,DELETE'))
 then 'PASS' else 'FAIL' end
union all select 'Relay rejects invalid credential',
 case when public.k90_fingerprint_relay(repeat('0',64),'NFZ8262800766','192.0.2.1','claim') is null
 then 'PASS' else 'FAIL' end;
