-- VERIFY: migration 0158 (purchase confirmation + one-time member welcome)

with checks(check_name, ok) as (
  values
    (
      'auto_welcome origin is accepted',
      exists (
        select 1 from pg_constraint
        where conrelid = 'public.whatsapp_messages'::regclass
          and conname = 'whatsapp_messages_origin_check'
          and pg_get_constraintdef(oid) like '%auto_welcome%'
      )
    ),
    (
      'auto_welcome row shape is enforced',
      exists (
        select 1 from pg_constraint
        where conrelid = 'public.whatsapp_messages'::regclass
          and conname = 'whatsapp_messages_auto_welcome_shape_check'
      )
    ),
    (
      'one welcome per gym member is enforced',
      exists (
        select 1 from pg_indexes
        where schemaname = 'public'
          and indexname = 'whatsapp_messages_auto_welcome_uq'
          and indexdef like '%organization_id, member_id%'
          and indexdef like '%auto_welcome%'
      )
    ),
    (
      'automatic welcome debits require automation enabled',
      pg_get_functiondef('app.require_enabled_automation_for_whatsapp_debit()'::regprocedure)
        like '%auto_welcome%'
    ),
    (
      'automatic debit guard is not client-callable',
      not has_function_privilege('anon', 'app.require_enabled_automation_for_whatsapp_debit()'::regprocedure, 'execute')
      and not has_function_privilege('authenticated', 'app.require_enabled_automation_for_whatsapp_debit()'::regprocedure, 'execute')
    )
)
select check_name, case when ok then 'PASS' else 'FAIL' end as result
from checks
order by check_name;
