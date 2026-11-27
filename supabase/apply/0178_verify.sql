-- Read-only verification of 0178. Run against the intended project reference.
with backup_table as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_catalog.pg_class c
  where c.oid = to_regclass('app.biometric_k90_pro_backups')
), checks (name, passed) as (
  select 'Private table with forced RLS',
    exists (select 1 from backup_table where relrowsecurity and relforcerowsecurity)
  union all
  select 'Neither application roles nor inherited grants can access backups',
    exists (select 1 from backup_table) and not exists (
      select 1 from backup_table b cross join unnest(array['anon', 'authenticated', 'service_role']) as roles(role_name)
      where has_table_privilege(roles.role_name, b.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         or has_any_column_privilege(roles.role_name, b.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
    )
  union all
  select 'Both credential payload fields are binary',
    (select count(*) = 2 from backup_table b join pg_catalog.pg_attribute a on a.attrelid = b.oid
      where not a.attisdropped and a.atttypid = 'bytea'::regtype
        and a.attname in ('fingerprint_ciphertext', 'card_ciphertext'))
  union all
  select 'Backups cascade when their device enrollment is deleted',
    exists (select 1 from backup_table b join pg_catalog.pg_constraint c on c.conrelid = b.oid
      where c.contype = 'f' and c.confdeltype = 'c'
        and c.confrelid = to_regclass('public.biometric_device_enrollments'))
  union all
  select 'K90 Pro scope and device identity guards are enabled',
    (select count(*) = 2 from pg_catalog.pg_trigger
      where not tgisinternal and tgenabled in ('O', 'A') and (
        (tgrelid = to_regclass('app.biometric_k90_pro_backups') and tgname = 'guard_biometric_k90_pro_backup')
        or (tgrelid = to_regclass('public.biometric_devices') and tgname = 'guard_biometric_k90_pro_backup_device')
      ))
  union all
  select 'Backup table is outside logical replication publications',
    exists (select 1 from backup_table) and not exists (
      select 1 from pg_catalog.pg_publication_tables
      where schemaname = 'app' and tablename = 'biometric_k90_pro_backups'
    )
)
select name, case when passed then 'PASS' else 'FAIL' end result
from checks
order by name;
