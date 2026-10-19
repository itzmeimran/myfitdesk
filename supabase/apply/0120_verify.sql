-- Read-only check for migration 0120 (expiry_watch_contacts). One result table.
select check_name, case when ok then 'PASS' else 'FAIL' end as result
from (
  values
    ('table exists', to_regclass('public.expiry_watch_contacts') is not null),
    ('RLS enabled', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.expiry_watch_contacts')), false)),
    ('select policy', exists(select 1 from pg_policies where schemaname='public' and tablename='expiry_watch_contacts' and policyname='expiry_watch_contacts_select')),
    ('insert policy', exists(select 1 from pg_policies where schemaname='public' and tablename='expiry_watch_contacts' and policyname='expiry_watch_contacts_insert')),
    ('one row per subscription per day', exists(select 1 from pg_indexes where schemaname='public' and tablename='expiry_watch_contacts' and indexdef ilike '%unique%(subscription_id, contact_date)%')),
    ('anon has no access', coalesce(not has_table_privilege('anon', to_regclass('public.expiry_watch_contacts'), 'select'), false)),
    ('authenticated can select + insert', coalesce(has_table_privilege('authenticated', to_regclass('public.expiry_watch_contacts'), 'select') and has_table_privilege('authenticated', to_regclass('public.expiry_watch_contacts'), 'insert'), false)),
    ('authenticated cannot update/delete', coalesce(not has_table_privilege('authenticated', to_regclass('public.expiry_watch_contacts'), 'update') and not has_table_privilege('authenticated', to_regclass('public.expiry_watch_contacts'), 'delete'), false))
) as t(check_name, ok);
