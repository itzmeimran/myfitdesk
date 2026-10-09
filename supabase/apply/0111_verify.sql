-- Read-only. Run after 0111_combined.sql (which needs 0110 applied first).
-- Every row should say PASS. Before the migration is applied they read FAIL.

select check_name, case when pass then 'PASS' else 'FAIL' end as result
from (
  select 'whatsapp_messages.invoice_id column exists' as check_name,
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'invoice_id') as pass
  union all select 'invoice_id is tied to an invoice of the same organization',
         exists (select 1 from pg_constraint where conname = 'whatsapp_messages_invoice_fk')
  union all select 'origin check allows auto_invoice',
         coalesce((select pg_get_constraintdef(oid) ilike '%auto_invoice%'
                   from pg_constraint where conname = 'whatsapp_messages_origin_check'), false)
  union all select 'origin check still allows the earlier origins',
         coalesce((select pg_get_constraintdef(oid) ilike '%auto_receipt%'
                          and pg_get_constraintdef(oid) ilike '%owner_notification%'
                          and pg_get_constraintdef(oid) ilike '%cron_reminder%'
                   from pg_constraint where conname = 'whatsapp_messages_origin_check'), false)
  union all select 'one automatic message per invoice (unique index)',
         exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'whatsapp_messages'
                 and indexname = 'whatsapp_messages_auto_invoice_uq')
  union all select 'whatsapp_integrations.invoice_enabled exists and defaults to on',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'whatsapp_integrations'
                   and column_name = 'invoice_enabled' and column_default = 'true')
) checks
order by pass, check_name;

-- Informational: how many gyms have automatic invoices switched on, and any invoice messages so far.
select count(*) filter (where invoice_enabled) as gyms_invoices_on, count(*) as gyms from public.whatsapp_integrations;
select status, count(*) as messages from public.whatsapp_messages where origin = 'auto_invoice' group by status order by status;
