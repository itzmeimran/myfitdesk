-- Read-only. Run this FIRST on the project you are about to deploy against
-- (Production: clbphruocsqsmklmrloq; Dev: pgedlnxuuelmtpmbkdwm).
-- It says which of 0109 / 0110 / 0111 are already applied, so you run only the
-- missing ones, in order. The three *_combined.sql scripts are NOT safe to re-run.

select migration, case when applied then 'APPLIED - skip' else 'MISSING - run ' || script end as action
from (
  select '0109 inventory integrity, returns, batches' as migration, '0109_combined.sql' as script,
         to_regclass('public.inventory_batch_allocations') is not null
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'inventory_products' and column_name = 'creation_key') as applied
  union all
  select '0110 product-sale invoices', '0110_combined.sql',
         to_regclass('public.inventory_invoices') is not null
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'inventory_sales' and column_name = 'invoice_id')
  union all
  select '0111 automatic WhatsApp invoice delivery', '0111_combined.sql',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'invoice_id')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'whatsapp_integrations' and column_name = 'invoice_enabled')
) s
order by migration;
