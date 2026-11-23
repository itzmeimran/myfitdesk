-- Read-only verification for 0172_whatsapp_contact_preferences.sql.
with checks(name, passed) as (
  values
    ('members permission status column', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'members'
        and column_name = 'whatsapp_permission_status' and is_nullable = 'NO'
    )),
    ('leads permission status column', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'leads'
        and column_name = 'whatsapp_permission_status' and is_nullable = 'NO'
    )),
    ('leads opt-out column', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'leads'
        and column_name = 'whatsapp_opt_out' and is_nullable = 'NO'
    )),
    ('current preference table with RLS', exists (
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'whatsapp_contact_preferences' and c.relrowsecurity
    )),
    ('immutable event table with RLS', exists (
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'whatsapp_contact_preference_events' and c.relrowsecurity
    )),
    ('contact preference primary key', exists (
      select 1 from pg_constraint
      where conrelid = 'public.whatsapp_contact_preferences'::regclass
        and contype = 'p'
        and pg_get_constraintdef(oid) like '%organization_id, phone_e164%'
    )),
    ('inbound STOP idempotency index', to_regclass('public.whatsapp_contact_preference_events_inbound_uidx') is not null),
    ('member phone inheritance trigger', exists (
      select 1 from pg_trigger
      where tgrelid = 'public.members'::regclass
        and tgname = 'members_apply_whatsapp_preference' and not tgisinternal
    )),
    ('lead phone inheritance trigger', exists (
      select 1 from pg_trigger
      where tgrelid = 'public.leads'::regclass
        and tgname = 'leads_apply_whatsapp_preference' and not tgisinternal
    )),
    ('preference RPC is security definer with fixed path', exists (
      select 1
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'set_whatsapp_contact_preference'
        and p.prosecdef
        and exists (select 1 from unnest(p.proconfig) setting where setting like 'search_path=%')
    )),
    ('authenticated can execute preference RPC', has_function_privilege(
      'authenticated',
      'public.set_whatsapp_contact_preference(uuid,text,text,text,text,uuid,text)',
      'EXECUTE'
    )),
    ('service role can execute preference RPC', has_function_privilege(
      'service_role',
      'public.set_whatsapp_contact_preference(uuid,text,text,text,text,uuid,text)',
      'EXECUTE'
    )),
    ('anonymous cannot execute preference RPC', not has_function_privilege(
      'anon',
      'public.set_whatsapp_contact_preference(uuid,text,text,text,text,uuid,text)',
      'EXECUTE'
    )),
    ('event rows cannot be updated by browser roles',
      not has_table_privilege('authenticated', 'public.whatsapp_contact_preference_events', 'UPDATE')
      and not has_table_privilege('anon', 'public.whatsapp_contact_preference_events', 'SELECT')
      and not has_table_privilege('service_role', 'public.whatsapp_contact_preference_events', 'INSERT')
      and not has_table_privilege('service_role', 'public.whatsapp_contact_preferences', 'UPDATE')
    )
)
select name, case when passed then 'PASS' else 'FAIL' end as result
from checks
order by name;

