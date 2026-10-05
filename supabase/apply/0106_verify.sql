-- Read-only: confirms migration 0106 landed.
select check_name, case when ok then 'PASS' else 'FAIL' end as result
from (
  values
    ('column invoice_number',
      exists (select 1 from information_schema.columns where table_schema='public' and table_name='whatsapp_credit_purchases' and column_name='invoice_number')),
    ('column receipt_claimed_at',
      exists (select 1 from information_schema.columns where table_schema='public' and table_name='whatsapp_credit_purchases' and column_name='receipt_claimed_at')),
    ('unique index on invoice_number',
      exists (select 1 from pg_indexes where schemaname='public' and indexname='whatsapp_credit_purchases_invoice_uq')),
    ('function attach_whatsapp_credit_invoice exists',
      to_regprocedure('public.attach_whatsapp_credit_invoice(uuid)') is not null),
    ('anon cannot execute it',
      coalesce(to_regprocedure('public.attach_whatsapp_credit_invoice(uuid)') is not null
        and not has_function_privilege('anon', to_regprocedure('public.attach_whatsapp_credit_invoice(uuid)'), 'execute'), false)),
    ('authenticated cannot execute it',
      coalesce(to_regprocedure('public.attach_whatsapp_credit_invoice(uuid)') is not null
        and not has_function_privilege('authenticated', to_regprocedure('public.attach_whatsapp_credit_invoice(uuid)'), 'execute'), false)),
    ('service_role can execute it',
      coalesce(to_regprocedure('public.attach_whatsapp_credit_invoice(uuid)') is not null
        and has_function_privilege('service_role', to_regprocedure('public.attach_whatsapp_credit_invoice(uuid)'), 'execute'), false))
) as t(check_name, ok);
