-- Read-only verification for 0173_restrict_whatsapp_contact_service_role_writes.sql.
with checks(name, passed) as (
  values
    ('service role can read current preferences', has_table_privilege(
      'service_role', 'public.whatsapp_contact_preferences', 'SELECT'
    )),
    ('service role cannot write current preferences',
      not has_table_privilege('service_role', 'public.whatsapp_contact_preferences', 'INSERT')
      and not has_table_privilege('service_role', 'public.whatsapp_contact_preferences', 'UPDATE')
      and not has_table_privilege('service_role', 'public.whatsapp_contact_preferences', 'DELETE')
    ),
    ('service role can read preference events', has_table_privilege(
      'service_role', 'public.whatsapp_contact_preference_events', 'SELECT'
    )),
    ('service role cannot write preference events',
      not has_table_privilege('service_role', 'public.whatsapp_contact_preference_events', 'INSERT')
      and not has_table_privilege('service_role', 'public.whatsapp_contact_preference_events', 'UPDATE')
      and not has_table_privilege('service_role', 'public.whatsapp_contact_preference_events', 'DELETE')
    ),
    ('service role keeps guarded RPC access', has_function_privilege(
      'service_role',
      'public.set_whatsapp_contact_preference(uuid,text,text,text,text,uuid,text)',
      'EXECUTE'
    ))
)
select name, case when passed then 'PASS' else 'FAIL' end as result
from checks
order by name;
